-- Dedicated Eloquence database only. Serialize with the migration job.
SET LOCAL search_path = pg_catalog;
SELECT pg_advisory_xact_lock(734201);
SELECT count(*) = 0 AS install_roles FROM pg_roles
WHERE rolname IN ('eloquence_migrator', 'eloquence_runtime') \gset
\if :install_roles
  CREATE ROLE eloquence_migrator LOGIN NOINHERIT;
  CREATE ROLE eloquence_runtime LOGIN NOINHERIT;
  SET LOCAL password_encryption = 'scram-sha-256';
  \password eloquence_migrator
  \password eloquence_runtime
\endif

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_roles r
      WHERE rolname IN ('eloquence_migrator', 'eloquence_runtime')
        AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
        AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid)
        AND NOT EXISTS (SELECT FROM pg_database WHERE datdba = r.oid)
     ) <> 2 THEN
    RAISE EXCEPTION 'Expected two dedicated, unprivileged Eloquence logins';
  END IF;
  EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO eloquence_migrator, eloquence_runtime', current_database());
END $$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC, eloquence_runtime;
GRANT USAGE, CREATE ON SCHEMA public TO eloquence_migrator;
GRANT USAGE ON SCHEMA public TO eloquence_runtime;

-- Upgrade the old single-role installation without changing data, checksums
-- or ownership of unrelated objects. Identity sequences follow their tables.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT relname FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
      AND relowner = current_user::regrole
      AND relname IN ('schema_migrations', 'users', 'auth_accounts', 'rooms',
        'memberships', 'messages', 'message_attachments', 'dm_invitations',
        'user_send_limits', 'send_rate_events', 'auth_sessions',
        'terms_acceptances', 'request_limits')
  LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO eloquence_migrator', item.relname);
  END LOOP;
  FOR item IN
    SELECT typname FROM pg_type
    WHERE typnamespace = 'public'::regnamespace AND typtype = 'e'
      AND typowner = current_user::regrole
      AND typname IN ('room_type', 'auth_provider', 'dm_invitation_status')
  LOOP
    EXECUTE format('ALTER TYPE public.%I OWNER TO eloquence_migrator', item.typname);
  END LOOP;
  IF EXISTS (SELECT FROM pg_proc WHERE oid = to_regprocedure('public.clear_deleted_account_send_limits()')
             AND proowner = current_user::regrole) THEN
    ALTER FUNCTION public.clear_deleted_account_send_limits() OWNER TO eloquence_migrator;
  END IF;
END $$;
