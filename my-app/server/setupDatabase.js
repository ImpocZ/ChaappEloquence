//Setup for db
import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { pool, assertDatabaseRole } from './db.js';

const packaged = new URL('../database/', import.meta.url);
const directory = existsSync(packaged) ? packaged : new URL('../migrations/', import.meta.url);
const adoptExisting = process.argv.includes('--adopt-existing');

async function setupDatabase() {
  const filenames = (await readdir(directory))
    .filter(name => name.endsWith('.sql'))
    .sort();

  if (directory !== packaged) filenames.unshift('00_initial.sql');

  if (filenames.length === 0) {
    throw new Error('No packaged migrations found.');
  }

  const migrations = [];

  for (const name of filenames) {
    const source = directory !== packaged && name === '00_initial.sql'
      ? new URL('../ChattingApp.sql', import.meta.url)
      : new URL(name, directory);
    const sql = await readFile(source, 'utf8');

    migrations.push({
      name,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
    });
  }

  const db = await pool.connect();

  try {
    await assertDatabaseRole(db, 'eloquence_migrator');
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(734201)');

    await db.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    if (adoptExisting) {
      const expectedFiles = [
        '00_initial.sql',
        '01_add_auth_accounts.sql',
        '02_link_messages_to_memberships.sql',
      ];

      if (JSON.stringify(filenames) !== JSON.stringify(expectedFiles)) {
        throw new Error('Adoption requires exactly the original three SQL files.');
      }

      const check = await db.query(`
        SELECT
          to_regclass('public.auth_accounts') IS NOT NULL
            AS has_auth_accounts,
          EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'memberships'
              AND column_name = 'membership_active'
          ) AS has_membership_active,
          EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'messages'
              AND column_name = 'membership_id'
          ) AS has_message_membership,
          NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public'
              AND (
                (table_name = 'users' AND column_name = 'github_id')
                OR
                (table_name = 'messages'
                  AND column_name IN ('user_id', 'room_id'))
              )
          ) AS old_columns_removed
      `);

      if (!Object.values(check.rows[0]).every(Boolean)) {
        throw new Error('Existing database does not match the expected migrations.');
      }

      for (const migration of migrations) {
        await db.query(
          `INSERT INTO schema_migrations (name, checksum)
           VALUES ($1, $2)
           ON CONFLICT (name) DO NOTHING`,
          [migration.name, migration.checksum]
        );
      }
    }

    const applied = await db.query(
      'SELECT name, checksum FROM schema_migrations'
    );

    const recorded = new Map(
      applied.rows.map(row => [row.name, row.checksum])
    );

    for (const migration of migrations) {
      if (recorded.has(migration.name)) {
        if (recorded.get(migration.name) !== migration.checksum) {
          throw new Error(`Previously applied migration changed: ${migration.name}`);
        }

        console.log(`Already applied: ${migration.name}`);
        continue;
      }

      await db.query(migration.sql.replace(/^\uFEFF/, ''));

      await db.query(
        'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)',
        [migration.name, migration.checksum]
      );

      console.log(`Applied: ${migration.name}`);
    }

    await db.query('LOCK TABLE rooms IN SHARE ROW EXCLUSIVE MODE');

    await db.query(`
      INSERT INTO rooms (name, type)
      SELECT seed.name, 'general'
      FROM (
        VALUES ('General'), ('Tech'), ('Off-topic')
      ) AS seed(name)
      WHERE NOT EXISTS (
        SELECT 1 FROM rooms
        WHERE rooms.type = 'general'
          AND rooms.name = seed.name
      )
    `);

    await db.query(`
      INSERT INTO memberships (user_id, room_id)
      SELECT users.user_id, rooms.room_id
      FROM users
      CROSS JOIN rooms
      WHERE rooms.type = 'general'
      ON CONFLICT (user_id, room_id) DO NOTHING
    `);

    // Grant access only to the objects needed by the running application.
    // Future tables and the migration ledger stay private by default.
    await db.query(`
      REVOKE ALL ON schema_migrations, users, rooms, memberships, messages,
        dm_invitations, auth_accounts, auth_sessions, message_attachments,
        terms_acceptances, request_limits, user_send_limits, send_rate_events
        FROM PUBLIC, eloquence_runtime;
      GRANT SELECT, INSERT (avatar_url) ON users TO eloquence_runtime;
      GRANT SELECT, INSERT (type) ON rooms TO eloquence_runtime;
      GRANT SELECT, INSERT ON memberships, messages, dm_invitations TO eloquence_runtime;
      GRANT UPDATE (username, avatar_url, deleted_at) ON users TO eloquence_runtime;
      GRANT UPDATE (membership_active, last_read_message_id) ON memberships TO eloquence_runtime;
      GRANT UPDATE (content, deleted_at, edited_at) ON messages TO eloquence_runtime;
      GRANT UPDATE (status, responded_at, intro_message) ON dm_invitations TO eloquence_runtime;
      GRANT SELECT, INSERT, DELETE ON message_attachments TO eloquence_runtime;
      GRANT SELECT, INSERT (user_id, provider, provider_user_id), DELETE
        ON auth_accounts TO eloquence_runtime;
      GRANT SELECT, INSERT (user_id, token_hash, expires_at), DELETE
        ON auth_sessions TO eloquence_runtime;
      GRANT UPDATE (verification_hash, verification_expires_at) ON auth_sessions
        TO eloquence_runtime;
      GRANT INSERT (user_id, terms_version, registration_hash) ON terms_acceptances TO eloquence_runtime;
      GRANT SELECT, INSERT, UPDATE, DELETE ON request_limits, user_send_limits, send_rate_events
        TO eloquence_runtime;
    `);

    await db.query('COMMIT');
    console.log('Database ready. General rooms and memberships seeded.');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

try {
  await setupDatabase();
} catch (error) {
  console.error('Database setup failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
