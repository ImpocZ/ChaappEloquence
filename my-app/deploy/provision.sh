#!/bin/sh
set -eu
# Run only in the database administrator job. Keep credentials out of argv,
# SQL text and logs. psql's password prompt generates the SCRAM verifier.
export PGPASSWORD
PGPASSWORD=$(cat "$PGPASSWORD_FILE")
migration=$(cat "$MIGRATION_PASSWORD_FILE")
runtime=$(cat "$RUNTIME_PASSWORD_FILE")
for value in "$PGPASSWORD" "$migration" "$runtime"; do
  case "$value" in
    ''|*'
'*|*"$(printf '\r')"*) echo 'Use nonempty, single-line passwords.' >&2; exit 1 ;;
  esac
done
if [ "$PGPASSWORD" = "$migration" ] || [ "$PGPASSWORD" = "$runtime" ] || [ "$migration" = "$runtime" ]; then
  echo 'Use separate passwords for all three database roles.' >&2
  exit 1
fi

# Verify pre-existing roles before giving either of them ownership or access.
check_logins() {
  PGPASSWORD=$migration psql -X -qw -U eloquence_migrator -c 'SELECT 1' >/dev/null
  PGPASSWORD=$runtime psql -X -qw -U eloquence_runtime -c 'SELECT 1' >/dev/null
}
existing=$(psql -X -qAtw -c "SELECT count(*) FROM pg_catalog.pg_roles
  WHERE rolname IN ('eloquence_migrator', 'eloquence_runtime')")
if [ "$existing" != 0 ]; then
  check_logins
fi

# Disconnect the control terminal so \password reads only the pipe.
printf '%s\n' "$migration" "$migration" "$runtime" "$runtime" |
  setsid --wait psql -X -qw --set=ON_ERROR_STOP=on --single-transaction -f "$(dirname "$0")/provision.sql"

if [ "$existing" = 0 ]; then
  check_logins
fi
