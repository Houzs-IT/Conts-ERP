# Backups and restoring them

Every night at 02:30 Malaysia time GitHub makes an encrypted copy of everything the ERP keeps in its database
and puts it in the private bucket `conts-db-backups` of the **Conts ERP** Cloudflare account. Each copy is kept
for 90 days. Only people who can sign in to that Cloudflare account can open that bucket. On the 1st of every
month GitHub also restores the newest copy into a throwaway database and checks it (step 5).

What is copied:

| Schema | What it holds |
|---|---|
| `pos` | the rental side: owners, units, bookings, statements, payouts, users, settings, the audit trail |
| `scm` | the supply chain engine: products, sales and purchase orders, stock, deliveries, accounts |
| `public` | the engine's own tables (its users, projects, service cases) and `pos_migrations`, the list of database updates applied |
| `demo`, `demo_pos` | the demo stores |
| `backup` | the rows some database updates kept before changing them |

Not copied, on purpose:

- **Supabase's own schemas** (`auth`, `storage`, `realtime`, `vault`, `graphql`, `graphql_public`, `extensions`,
  `pgbouncer`, `pgsodium`, `supabase_functions`, `supabase_migrations`, `net`, `cron`, `pgmq`). The ERP keeps no
  records there: it has its own users and sessions, and files are not in the database. Supabase owns them with
  roles a restore cannot act as, and every new Supabase project arrives with its own.
- **Photos and documents**: they are in Cloudflare R2, not in this database.

If a schema appears in the database that is in neither list, the nightly run prints a warning naming it, so it is
not left out without anyone deciding.

The copy is encrypted with a passphrase only you hold. Without the passphrase a downloaded copy is
unreadable, and nobody (including GitHub) can restore it.

---

## 1. Set it up (once, about 10 minutes)

You add three secrets to the GitHub repository. Do this yourself; never paste either of them into a chat.

**a. Get the database connection string**

1. Open https://supabase.com/dashboard and sign in.
2. Open the production project: its id is `cweomoenhsjvsxfsmiiw` (check the address bar).
3. Click **Connect** at the top of the page.
4. Under **Connection string**, pick **Session pooler** (not "Direct connection": GitHub cannot reach
   that one; not "Transaction pooler": backups do not work through it).
5. Copy the string. It looks like
   `postgresql://postgres.cweomoenhsjvsxfsmiiw:[YOUR-PASSWORD]@aws-0-....pooler.supabase.com:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with the database password. If you do not have it, use **Reset database
   password** on the project's Database settings page, then update `.dev.vars.production` on your computer
   with the new password too.

**b. Choose a backup passphrase**

Make up a long passphrase (at least 12 characters; four or five random words is good). Write it down
somewhere safe that is **not** GitHub, for example your password manager. If it is lost, every backup is
lost with it.

**c. Add both to GitHub**

1. Open https://github.com/hookka-dev/Conts-ERP
2. Click **Settings** (top bar of the repository) > **Secrets and variables** (left side) > **Actions**.
3. Click **New repository secret**. Name: `PROD_DB_URL`. Secret: the connection string from (a).
   Click **Add secret**.
4. Click **New repository secret** again. Name: `BACKUP_PASSPHRASE`. Secret: the passphrase from (b).
   Click **Add secret**.
5. `R2_UPLOAD_TOKEN` is already there (the photo upload uses it too): a Cloudflare API token that may write
   to R2 storage. If it is ever replaced, the new one needs **Workers R2 Storage: Edit**.

## 2. Run it once now, by hand

1. Open https://github.com/hookka-dev/Conts-ERP/actions
2. Click **Nightly database backup** on the left.
3. Click **Run workflow** (right side), keep branch `main`, click the green **Run workflow**.
4. Wait about two minutes and refresh. A green tick means it worked: the run page says
   **Backup kept** with the file name, and the job has read the copy back from the storage to compare it.
5. Open the **Dump, compress and encrypt** step: the last line names the schemas and says how many tables and
   rows were copied, for example `Backup written: ... schemas: backup demo demo_pos pos public scm, 982 tables, ...`

A red cross: click the run to see why. "Repository secret(s) not set" means step 1c was missed;
"connection refused" or "password authentication failed" means the connection string in step 1a is
wrong (check it is the **Session pooler** one and the password is in it).

From then on it runs every night by itself. When a scheduled run fails, GitHub emails the person who last changed the workflow file, not necessarily you, so glance at the Actions page once a week: the newest **Nightly database backup** run should have a green tick.

## 3. Check a backup is good (any time, does not touch any database)

On a computer with this repository and Node installed:

1. Open https://dash.cloudflare.com , choose the **Conts ERP** account, then **R2** > `conts-db-backups`, and
   download the newest `conts-erp-<date>.sql.gz.enc` (`latest.txt` in the bucket holds its name; copies from
   before 2027 are called `conts-pos-...` and hold the rental side only; they still restore).
2. In the repository folder run:

   ```
   node scripts/restore-backup.mjs --file=<path to the .sql.gz.enc> --check-only
   ```

3. Type the backup passphrase when asked (nothing shows while you type). It prints every table and its
   row count. "The passphrase is wrong" means the passphrase does not match that backup.

## 4. Restore

Restoring **replaces** the data in the database you point it at. Practise on staging first.

**Into staging (a drill, or to inspect old data):**

1. Get the staging connection string the same way as step 1a, from project `ecgyrmblqfxvbfjlqkdq`.
2. Run:

   ```
   node scripts/restore-backup.mjs --file=<path to the .sql.gz.enc> --prompt --replace
   ```

3. Paste the **staging** connection string when asked, then the backup passphrase. It shows the target
   project id before it does anything, restores, then compares every table's row count with the backup
   and prints `All N tables match`. Any `DIFF` line means do not rely on that restore.

**Into production (only after data loss):**

Same command; the script refuses production unless you also add exactly:

```
--confirm-production="restore over production cweomoenhsjvsxfsmiiw"
```

Before doing that: take a fresh backup of what is there now (step 2), so the restore can be undone, and
tell staff to stop using the system until it is finished. After the restore, sign in and check a few
bookings and the latest owner statement.

**Into a brand new database:** run the same command against it (no `--replace` needed), then set the two apps'
database passwords with `node scripts/migrate-pg.mjs --prompt` (POS_APP_PASSWORD, SCM_ENGINE_PASSWORD) and point
the Cloudflare Hyperdrive settings at the new database.

**"This restore takes about N locks in one transaction and the target allows M":** the restore is one
transaction, so it either finishes or changes nothing, and the whole ERP is more tables than a database lets one
transaction hold by default. Nothing was touched. Either raise `max_locks_per_transaction` on the target
(Supabase: Database > Settings, needs a restart), or add `--stepwise`, which does the same restore in many small
transactions. If a `--stepwise` restore stops part-way the target is half restored: run it again with `--replace`.

After any restore that will be used for real, check who can reach the tables:
`node scripts/check-rls-posture.mjs` (its first lines say how to run it).

## 5. The monthly restore drill

`.github/workflows/restore-drill.yml` runs at 04:30 Malaysia time on the 1st of each month, and any time by hand
(**Actions** > **Monthly restore drill** > **Run workflow**). It needs no setup beyond step 1: it uses
`BACKUP_PASSPHRASE` and `R2_UPLOAD_TOKEN`, and it never connects to production or staging.

What it does: downloads the newest backup, decrypts it, starts an empty PostgreSQL of the same version the backup
came from (the backup says which), restores into it with the same `scripts/restore-backup.mjs` you would use, and
compares every table's row count with the count recorded when the backup was taken.

- Green tick: the newest backup can be restored and every table came back whole.
- Red cross: open the run. "tables do not match" names the tables; "more than 3 days old" means the nightly backup
  has stopped; "no latest.txt" means no backup has been kept since the drill was added (run step 2 once);
  "secret(s) not set" means step 1.

The log is public, so it shows table names and how many differ, never a row or a count.

## How it works (for whoever maintains it)

- `.github/workflows/backup.yml` runs `scripts/backup-dump.sh` with the PostgreSQL 18 client: one `pg_dump` of the
  schemas above as plain SQL INSERTs, then comment lines with the schemas, the extensions, the exact row count of
  every table, and the owner and grants of every table, sequence, function and schema. The dump, the counts and
  the access lines read one exported snapshot, so they describe the same moment. Then `gzip -9` and `openssl enc
  -aes-256-cbc -pbkdf2 -iter 200000 -md sha256`. Only the encrypted file leaves the job: `wrangler r2 object put`
  into `conts-db-backups` (no public address; the bucket rule `keep-90-days` removes old copies), then read back
  and compared byte for byte, and only then named in `latest.txt`.
- `scripts/restore-backup.mjs` decrypts the same format in Node (no openssl or psql needed), refuses a target
  that already has tables in those schemas unless `--replace`, refuses production without the phrase, restores in
  one transaction (all or nothing), then puts back the owners and grants the backup recorded (the dump itself
  carries none, so it loads into any database) and checks the counts. Roles that are missing are created without
  a password.
- `.github/workflows/restore-drill.yml` is step 5. `src/lib/backupWorkflow.test.mjs` fails if the encryption, the
  read-back compare or the fail-when-a-secret-is-missing rule is removed.
- Proven locally on 1 Jan 2027 against a database built from every migration plus the demo data (982 tables in
  the six schemas): dump, restore into an empty database, all tables matched, and owners, grants, indexes,
  constraints and triggers were the same as the source. The rental-only restore of 10 Oct 2026 still passes with
  a backup made by the script as it was then.
- Not measured: the size of a production backup now that it holds the engine. The rental side alone was a few
  megabytes; look at the first nightly run's last line and at the bucket.
