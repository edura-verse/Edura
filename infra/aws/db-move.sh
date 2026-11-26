#!/usr/bin/env bash
# Copies Edura's database (schemas public and drizzle: every table, row, policy, grant and the
# migration history) into a NEW, empty database that the app's bootstrap has already prepared
# (roles, uuidv7(), schema grants). Used by .github/workflows/database-move.yml.
#
#   FROM_URL         admin login on the old database (Supabase "postgres"; must bypass RLS)
#   TO_URL           admin login on the new database
#   TO_MIGRATOR_URL  app_migrator on the new database: everything is restored as the table owner
#   WORK             scratch directory (the dump holds personal data: keep it private)
#   FREEZE=1         first make the old database read-only for the app, so nothing written there
#                    after the copy can be lost; undo with thaw (see the workflow)
#
# Prints names and counts only, never row contents.
set -euo pipefail
fail() { echo "::error::$*" >&2; exit 1; }
q() { psql "$1" -v ON_ERROR_STOP=1 -Atq -c "$2"; }

# ---- 1. Preconditions: both admins see every row (FORCE ROW LEVEL SECURITY binds even table
# owners), the admin may read our tables, and the new database holds nothing of ours yet.
for v in FROM_URL TO_URL; do
  [ "$(q "${!v}" "select rolbypassrls or rolsuper from pg_roles where rolname = current_user")" = t ] \
    || fail "$v: this login cannot bypass row-level security, so it would copy no rows"
  # Lets the admin read tables owned by app_migrator (Supabase's postgres is not a superuser).
  q "${!v}" "GRANT app_migrator TO current_user WITH INHERIT TRUE, SET TRUE" >/dev/null \
    || fail "$v: could not give the admin access to app_migrator's tables"
done
[ "$(q "$TO_URL" "select count(*) from pg_tables where schemaname in ('public', 'drizzle')")" = 0 ] \
  || fail "the new database already has tables: refusing to copy over them"
[ "$(q "$TO_URL" "select count(*) from pg_roles where rolname in ('app_migrator', 'app_runtime', 'app_platform')")" = 3 ] \
  || fail "the new database has not been bootstrapped (app roles missing)"

DB=$(q "$FROM_URL" "select current_database()")
if [ "${FREEZE:-}" = 1 ]; then
  # ALTER ROLE ... SET applies to new connections; the app server is already stopped.
  q "$FROM_URL" "ALTER ROLE app_runtime IN DATABASE \"$DB\" SET default_transaction_read_only = on;
                 ALTER ROLE app_platform IN DATABASE \"$DB\" SET default_transaction_read_only = on"
  echo "old database is now read-only for the app"
fi

# ---- 2. Dump our two schemas (the same command as backup.yml).
umask 077
pg_dump "$FROM_URL" --format=custom --schema=public --schema=drizzle --file="$WORK/db.dump"

# ---- 3. Restore only what app_migrator owns: the bootstrap already made the rest (the public
# schema itself, uuidv7(), Supabase's own grants) and app_migrator could not recreate it anyway.
pg_restore --list "$WORK/db.dump" | grep -v '^;' | grep -v '^$' >"$WORK/all.list"
awk '$NF == "app_migrator"' "$WORK/all.list" >"$WORK/keep.list"
echo "left out (made by the bootstrap):"
awk '$NF != "app_migrator" { $1 = $2 = $3 = ""; print "  " $0 }' "$WORK/all.list"
[ -s "$WORK/keep.list" ] || fail "the dump holds nothing owned by app_migrator"

# Extensions are not part of a schema dump: add the ones our objects use (pg_trgm is trusted, so
# app_migrator may) before the indexes that need them.
for ext in $(q "$FROM_URL" "select e.extname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where n.nspname = 'public'"); do
  q "$TO_MIGRATOR_URL" "CREATE EXTENSION IF NOT EXISTS \"$ext\" WITH SCHEMA public"
done

# One transaction: either everything arrives or nothing does. Rows load before constraints,
# triggers and row-level security are switched on (pg_dump puts those after the data).
# Newer Supabase projects switch row-level security on for every table as it is created (event
# trigger ensure_rls); with FORCE that would refuse the table owner's own data load. So after the
# tables exist it is switched off again, and the post-data section then switches it on exactly
# where the old database had it (checked below as rls-enabled).
part() { pg_restore --use-list="$WORK/keep.list" --no-owner --section="$1" --file=- "$WORK/db.dump"; }
{
  part pre-data
  cat <<'SQL'
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT c.oid::regclass AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity LOOP
    EXECUTE format('ALTER TABLE %s DISABLE ROW LEVEL SECURITY', t.rel);
  END LOOP;
END $$;
SQL
  part data
  part post-data
} >"$WORK/restore.sql"
rm -f "$WORK/db.dump"
psql "$TO_MIGRATOR_URL" -v ON_ERROR_STOP=1 -q --single-transaction -f "$WORK/restore.sql" >/dev/null
rm -f "$WORK/restore.sql"

# ---- 4. Prove it: the same rows in every table, and the same security around them.
counts() {
  psql "$1" -v ON_ERROR_STOP=1 -Atq <<'SQL'
select table_schema || '.' || table_name || ' ' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_schema in ('public', 'drizzle') and table_type = 'BASE TABLE'
union all select 'policies ' || count(*) from pg_policies where schemaname = 'public'
union all select 'rls-enabled ' || string_agg(c.relname, ',' order by c.relname) from pg_class c
  join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relrowsecurity
union all select 'forced-rls ' || count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relforcerowsecurity
union all select 'grants ' || count(*) from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('app_runtime', 'app_platform', 'app_migrator')
union all select 'indexes ' || count(*) from pg_indexes where schemaname = 'public'
union all select 'triggers ' || count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not t.tgisinternal
order by 1
SQL
}
counts "$FROM_URL" >"$WORK/from.txt"
counts "$TO_URL" >"$WORK/to.txt"
if ! diff -u "$WORK/from.txt" "$WORK/to.txt"; then
  fail "the copy differs from the original (see above)"
fi
echo "copy verified: $(grep -c '^public\.' "$WORK/to.txt") tables, $(awk '/^public\./ { s += $2 } END { print s + 0 }' "$WORK/to.txt") rows, policies, grants, indexes and triggers match"
