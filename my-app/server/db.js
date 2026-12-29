import { readSecret } from "./secrets.js";
import pg from 'pg';

const { Pool } = pg;

// Bound both connection setup and waits for a free client. Migrations share
// this pool configuration, so avoid imposing a short limit on running SQL.
export const pool = new Pool({
  password: readSecret("PGPASSWORD"),
  connectionTimeoutMillis: 5_000,
  keepAlive: true,
  idle_in_transaction_session_timeout: 30_000,
});

// A server error and the following socket close can describe the same loss.
const reported = new WeakSet();
function reportConnectionError(error, client) {
  if (client && reported.has(client)) return;
  if (client) reported.add(client);
  // The driver can attach the client and connection details to this error.
  console.error("PostgreSQL connection lost:", error.code ?? "unknown");
}

// pg discards broken idle clients and emits the error on the pool. While a
// transaction owns a client, connection errors are emitted on the client itself.
pool.on("error", reportConnectionError);
pool.on("connect", client => {
  client.on("error", error => reportConnectionError(error, client));
});

// Fail closed if deployment credentials are mixed up or a role was elevated.
export async function assertDatabaseRole(db, expected) {
  const { rows } = await db.query(`
    SELECT current_user = $1 AND session_user = current_user
      AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid)
      AND NOT has_database_privilege(current_database(), 'CREATE, TEMPORARY')
      AND ($1 <> 'eloquence_runtime' OR (
        NOT has_any_column_privilege(to_regclass('public.schema_migrations'), 'SELECT, INSERT, UPDATE')
        AND NOT has_table_privilege(to_regclass('public.schema_migrations'), 'DELETE, TRUNCATE')
        AND NOT has_column_privilege(to_regclass('public.auth_sessions'), 'expires_at', 'UPDATE')
        AND has_column_privilege(to_regclass('public.auth_sessions'), 'verification_hash', 'UPDATE')
        AND has_column_privilege(to_regclass('public.messages'), 'edited_at', 'UPDATE')
        AND NOT has_column_privilege(to_regclass('public.messages'), 'membership_id', 'UPDATE')
      ))
      AND has_schema_privilege('public', 'CREATE') = ($1 = 'eloquence_migrator')
      AS allowed
    FROM pg_roles r WHERE rolname = current_user
  `, [expected]);
  if (!rows[0]?.allowed) {
    throw Object.assign(new Error(`Expected restricted database role ${expected}`), {
      code: "DATABASE_ROLE_MISMATCH",
    });
  }
}
