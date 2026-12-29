import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import pg from "pg";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Use a private Unix socket, never the developer's PostgreSQL server or volumes.
// Run before importing the application, which creates its pool at module load.
export function startTestDatabase() {
  const bin = process.env.PG_BINDIR ||
    execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
  const root = mkdtempSync("/tmp/eloquence-test-");
  const data = join(root, "data");
  const run = (name, args) => execFileSync(join(bin, name), args, {
    cwd: root,
    env: { PATH: process.env.PATH, LC_ALL: "C" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const user = "eloquence_test";
  run("initdb", ["-D", data, "-U", user, "--encoding=UTF8", "--no-locale",
    "--auth-local=trust", "--auth-host=reject"]);
  const hba = join(data, "pg_hba.conf");
  writeFileSync(hba, "local all eloquence_runtime,eloquence_migrator scram-sha-256\n" +
    readFileSync(hba, "utf8"));
  appendFileSync(join(data, "postgresql.conf"),
    "\nlisten_addresses = ''\nunix_socket_directories = '" + root + "'\n");
  run("pg_ctl", ["-D", data, "-l", join(root, "postgres.log"), "-w", "start"]);

  for (const key of Object.keys(process.env)) {
    if (key.startsWith("PG") || key.startsWith("DOTENV_CONFIG_") || key.endsWith("_FILE")) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, {
    DOTENV_CONFIG_PATH: join(root, ".env"),
    DOTENV_CONFIG_QUIET: "true",
    PG_BINDIR: bin, TRUSTED_PROXIES: "", PGHOST: root, PGUSER: user, PGDATABASE: "postgres", PGPORT: "5432",
    SECRET_KEY1: randomBytes(32).toString("hex"),
    SECRET_KEY2_FILE: join(root, "test-key"),
    FRONTEND_ORIGIN: "http://localhost:5173",
    GITHUB_CLIENT_ID: "test", GITHUB_CLIENT_SECRET: "test",
    GITHUB_CALLBACK_URL: "http://localhost:5173/callback",
    GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test",
    GOOGLE_CALLBACK_URL: "http://localhost:5173/auth/google/callback",
    GIF_API_KEY: "test",
  });
  // Exercise both the environment and mounted-file paths during real sign-ins.
  delete process.env.SECRET_KEY2;
  writeFileSync(process.env.SECRET_KEY2_FILE, randomBytes(32).toString("hex") + "\n");
  return () => {
    run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    // Only the private fixture directory allocated above.
    rmSync(root, { recursive: true, force: true });
  };
}

// Reproduce a volume from before role separation, including its ledger and data.
async function installPreviousVersion(db) {
  const migrations = new URL("../migrations/", import.meta.url);
  await db.query("CREATE TABLE schema_migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())");
  for (const name of ["00_initial.sql", ...readdirSync(migrations).filter(n => n.endsWith(".sql") && n < "12_").sort()]) {
    const file = name === "00_initial.sql" ? new URL("../ChattingApp.sql", import.meta.url) : new URL(name, migrations);
    const sql = readFileSync(file, "utf8");
    await db.query(sql.replace(/^\uFEFF/, ""));
    await db.query("INSERT INTO schema_migrations(name, checksum) VALUES ($1,$2)",
      [name, createHash("sha256").update(sql).digest("hex")]);
  }
  await db.query("INSERT INTO users (username) VALUES ('preserved')");
  await db.query(`
    INSERT INTO rooms (name, type) VALUES ('General', 'general');
    INSERT INTO memberships (user_id, room_id) SELECT user_id, room_id FROM users CROSS JOIN rooms;
    INSERT INTO messages (membership_id, content) SELECT membership_id, 'old message' FROM memberships;
  `);
  await db.query("CREATE TABLE unrelated(id int)");
  // Simulate accidental grants from a previous installation.
  await db.query("GRANT SELECT ON schema_migrations TO PUBLIC");
  await db.query("GRANT UPDATE (expires_at) ON auth_sessions TO eloquence_runtime");
}

export async function initializeSchema() {
  const root = process.env.PGHOST;
  const admin = new pg.Client();
  await admin.connect();
  try {
    const { rows } = await admin.query("SHOW unix_socket_directories");
    if (rows[0].unix_socket_directories !== root || !root.startsWith("/tmp/eloquence-test-")) {
      throw new Error("The connection is outside the temporary test directory.");
    }
    await admin.query("CREATE DATABASE upgrade_test");
  } finally {
    await admin.end();
  }
  const credentials = {};
  for (const key of ["PGPASSWORD", "MIGRATION_PASSWORD", "RUNTIME_PASSWORD"]) {
    const path = join(root, key);
    writeFileSync(path, randomBytes(32).toString("base64") + "\n", { mode: 0o600 });
    credentials[key + "_FILE"] = path;
  }
  const run = (database, twice = false) => {
    const env = { ...process.env, PATH: process.env.PG_BINDIR + ":" + process.env.PATH, PGDATABASE: database };
    const provision = fileURLToPath(new URL("../deploy/provision.sh", import.meta.url));
    const setup = fileURLToPath(new URL("../server/setupDatabase.js", import.meta.url));
    for (let pass = 0; pass <= Number(twice); pass++) {
      execFileSync("sh", [provision], { env: { ...env, ...credentials } });
      execFileSync(process.execPath, [setup], { env: { ...env,
        PGUSER: "eloquence_migrator", PGPASSWORD_FILE: credentials.MIGRATION_PASSWORD_FILE } });
    }
  };
  run("postgres", true);
  const old = new pg.Client({ database: "upgrade_test" });
  await old.connect();
  try {
    await installPreviousVersion(old);
    run("upgrade_test");
    const result = await old.query(`
      SELECT username FROM users WHERE username = 'preserved'
        AND (SELECT count(*) FROM schema_migrations) = 14
        AND EXISTS (SELECT FROM messages WHERE content = 'old message' AND edited_at IS NULL)
        AND has_column_privilege('eloquence_runtime','messages','edited_at','UPDATE')
        AND (SELECT tableowner FROM pg_tables WHERE tablename = 'unrelated') = current_user
        AND (SELECT tableowner FROM pg_tables WHERE tablename = 'users') = 'eloquence_migrator'
        AND has_column_privilege('eloquence_runtime','auth_sessions','verification_hash','UPDATE')
        AND NOT has_table_privilege('eloquence_runtime','schema_migrations','SELECT')
        AND NOT has_column_privilege('eloquence_runtime','auth_sessions','expires_at','UPDATE')
    `);
    if (result.rowCount !== 1) throw new Error("Upgrade did not preserve the previous installation");
  } finally {
    await old.end();
  }
  const owner = new pg.Client({ user: "eloquence_migrator",
    password: readFileSync(credentials.MIGRATION_PASSWORD_FILE, "utf8").trim() });
  await owner.connect();
  process.env.PGUSER = "eloquence_runtime";
  process.env.PGPASSWORD_FILE = credentials.RUNTIME_PASSWORD_FILE;
  return owner;
}
