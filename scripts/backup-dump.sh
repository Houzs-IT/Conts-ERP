#!/usr/bin/env bash
# Makes one encrypted backup of everything this ERP keeps in its database: the rental side (schema pos), the
# supply chain engine (schemas scm and public, which also holds public.pos_migrations), the demo stores (demo,
# demo_pos) and the copies some migrations keep of the rows they changed (backup). Used by the nightly
# .github/workflows/backup.yml and, with a local database, to prove a restore works (docs/DR-RUNBOOK.md).
#
#   DB_URL=<connection string> BACKUP_PASSPHRASE=<passphrase> scripts/backup-dump.sh <out dir>
#
# Writes <out dir>/conts-erp-<UTC time>.sql.gz.enc: plain SQL (INSERT statements, so the restore needs no psql),
# gzipped, then encrypted with AES-256 (openssl enc, PBKDF2 200,000 rounds). After the SQL come comment lines the
# restore reads: the schemas, the extensions, the row count of every table, and who owns and may use each table,
# sequence, function and schema. The dump, the counts and the access lines read ONE snapshot of the database, so they
# describe the same moment. Nothing unencrypted is left behind. Prints counts and sizes only, never data.
# PG_BIN may name the folder holding pg_dump and psql.
#
# NOT copied, on purpose: the schemas Supabase runs for itself (auth, storage, realtime, vault, graphql,
# graphql_public, extensions, pgbouncer, pgsodium, supabase_functions, supabase_migrations, net, cron, pgmq and the
# like). This ERP keeps no rows there (it has its own users and sessions, and files are in Cloudflare R2), Supabase
# owns them with roles a restore cannot act as, and every new project arrives with its own. Any OTHER schema found
# in the database is named in a warning, so a new one is not left out without anyone deciding.
set -euo pipefail
: "${DB_URL:?DB_URL is not set}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
if [ "${#BACKUP_PASSPHRASE}" -lt 12 ]; then echo "BACKUP_PASSPHRASE must be at least 12 characters." >&2; exit 1; fi
out="${1:-.}"
bin="${PG_BIN:+$PG_BIN/}"
mkdir -p "$out"
stamp="$(date -u +%Y-%m-%dT%H%MZ)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
sql="$work/conts-erp-$stamp.sql"

# What is copied when it exists, what must exist or the backup is refused, and what is Supabase's own.
COPIED="pos public scm demo demo_pos backup"
REQUIRED="pos public scm"
SUPABASE="auth storage realtime _realtime vault graphql graphql_public extensions pgbouncer pgsodium pgsodium_masks supabase_functions supabase_migrations net cron pgmq _analytics _supavisor"

query() { "${bin}psql" "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
present="$(query -c "select nspname from pg_namespace where nspname = any(string_to_array('$COPIED', ' ')) order by 1" | tr '\n' ' ')"
for s in $REQUIRED; do
  case " $present " in *" $s "*) ;; *) echo "::error::schema $s is not in this database, nothing was backed up"; exit 1 ;; esac
done
undecided="$(query -c "select nspname from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema'
  and nspname <> all(string_to_array('$COPIED $SUPABASE', ' ')) order by 1" | tr '\n' ' ')"
if [ -n "${undecided// /}" ]; then
  echo "::warning::schema(s) in the database that the backup neither copies nor knows as Supabase's own: $undecided(scripts/backup-dump.sh)"
fi
flags=""
for s in $present; do flags="$flags --schema=$s"; done

# One transaction holds the snapshot: pg_dump reads it (--snapshot), and the counts and access lines are read in it.
export DUMP_OUT="$work/dump.sql" DUMP_FLAGS="$flags" DUMP_BIN="${bin}pg_dump" DUMP_URL="$DB_URL"
"${bin}psql" "$DB_URL" -X -q -At -F ' ' -v ON_ERROR_STOP=1 -v schemas="${present% }" -v counts="$work/counts.txt" -v access="$work/access.txt" -v extensions="$work/extensions.txt" -v relations="$work/relations.txt" <<'SQL'
begin isolation level repeatable read, read only;
set local idle_in_transaction_session_timeout = 0;
set local search_path = '';
select pg_export_snapshot() as snap \gset
\setenv DUMP_SNAPSHOT :snap
\! "$DUMP_BIN" "$DUMP_URL" --snapshot="$DUMP_SNAPSHOT" $DUMP_FLAGS --no-owner --no-privileges --inserts --rows-per-insert=500 --file="$DUMP_OUT.part" && mv "$DUMP_OUT.part" "$DUMP_OUT"

-- Exact row counts, so a restore can prove every table came back whole. A table that belongs to an extension is not
-- in the dump, so it is not counted.
\o :counts
select format('select %L, count(*) from %I.%I', n.nspname || '.' || c.relname, n.nspname, c.relname)
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r', 'p') and n.nspname = any(string_to_array(:'schemas', ' '))
   and not exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
 order by n.nspname, c.relname
\gexec

-- How many locks a restore in one transaction takes: every table, index, sequence and view, and the overflow
-- storage of the tables that have one.
\o :relations
select count(*) + 2 * count(nullif(c.reltoastrelid, 0))
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
 where n.nspname = any(string_to_array(:'schemas', ' ')) and c.relkind in ('r', 'p', 'i', 'I', 'S', 'v', 'm');

\o :extensions
select e.extname, n.nspname from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid = e.extnamespace where e.extname <> 'plpgsql' order by 1;

-- Who owns what and who may use it, as statements the restore runs after the data is in. The dump itself carries
-- neither (--no-owner --no-privileges), so that it loads into any database; these lines put the access back exactly.
-- What the database's own admin roles own is left to whoever restores.
\o :access
with rel as (
  select c.oid, c.relkind, c.relowner, c.relacl, format('%I.%I', n.nspname, c.relname) as ident,
         case when c.relkind = 'S' then 'SEQUENCE' else 'TABLE' end as word,
         -- a sequence that belongs to a column changes owner with its table, but keeps grants of its own
         exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i')) as follows
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = any(string_to_array(:'schemas', ' ')) and c.relkind in ('r', 'p', 'v', 'm', 'S')
     and not exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
), fn as (
  select p.oid, p.proowner, p.proacl, p.oid::regprocedure::text as ident
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = any(string_to_array(:'schemas', ' '))
     and not exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
), sch as (
  select n.oid, n.nspowner, n.nspacl, format('%I', n.nspname) as ident from pg_catalog.pg_namespace n
   where n.nspname = any(string_to_array(:'schemas', ' '))
), own as (
  select format('ALTER SCHEMA %s OWNER TO %I', ident, r.rolname) as line from sch join pg_catalog.pg_roles r on r.oid = nspowner
   where r.rolname not in ('postgres', 'supabase_admin', 'pg_database_owner') and r.rolname <> current_user
  union all
  select format('ALTER TABLE %s OWNER TO %I', ident, r.rolname) from rel join pg_catalog.pg_roles r on r.oid = relowner
   where not follows and r.rolname not in ('postgres', 'supabase_admin') and r.rolname <> current_user
  union all
  select format('ALTER ROUTINE %s OWNER TO %I', ident, r.rolname) from fn join pg_catalog.pg_roles r on r.oid = proowner
   where r.rolname not in ('postgres', 'supabase_admin') and r.rolname <> current_user
), may as (
  select 'SCHEMA ' || ident as what, a.grantee, a.privilege_type, nspowner as owner
    from sch, aclexplode(coalesce(nspacl, acldefault('n', nspowner))) a
  union all
  select word || ' ' || ident, a.grantee, a.privilege_type, relowner
    from rel, aclexplode(coalesce(relacl, acldefault(case when relkind = 'S' then 's' else 'r' end::"char", relowner))) a
  union all
  select 'ROUTINE ' || ident, a.grantee, a.privilege_type, proowner
    from fn, aclexplode(coalesce(proacl, acldefault('f', proowner))) a
)
select 'owner ' || line from own
union all
select 'grant ' || format('GRANT %s ON %s TO %s', string_agg(privilege_type, ', ' order by privilege_type), what,
                          case when grantee = 0 then 'PUBLIC' else format('%I', (select rolname from pg_catalog.pg_roles where oid = grantee)) end)
  from may where grantee <> owner group by what, grantee
 order by 1;
\o
commit;
SQL
if [ ! -s "$work/dump.sql" ]; then echo "::error::pg_dump did not finish, nothing was backed up"; exit 1; fi
if [ ! -s "$work/counts.txt" ]; then echo "::error::no table was counted, nothing was backed up"; exit 1; fi

{
  echo "-- Conts ERP backup, $stamp. Restore with scripts/restore-backup.mjs (docs/DR-RUNBOOK.md)."
  cat "$work/dump.sql"
  echo "-- schemas ${present% }"
  echo "-- relations $(cat "$work/relations.txt")"
  sed 's/^/-- extension /' "$work/extensions.txt"
  sed 's/^/-- rowcount /' "$work/counts.txt"
  sed 's/^/-- access /' "$work/access.txt"
} > "$sql"

gzip -9 "$sql"
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_PASSPHRASE -in "$sql.gz" -out "$out/conts-erp-$stamp.sql.gz.enc"

tables="$(wc -l < "$work/counts.txt" | tr -d ' ')"
rows="$(awk '{s += $2} END {print s + 0}' "$work/counts.txt")"
echo "Backup written: conts-erp-$stamp.sql.gz.enc ($(wc -c < "$out/conts-erp-$stamp.sql.gz.enc" | tr -d ' ') bytes), schemas: ${present% }, $tables tables, $rows rows."
