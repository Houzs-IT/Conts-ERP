# Store review account

Apple and Google reviewers sign in to erp.theconts.com. They see invented data kept in the Postgres schema `review`,
reached through the database login `pos_review`, which has no rights on the real tables. Real staff are unaffected.
The app reaches the copy through a Hyperdrive config of its own, `conts-erp-review` (caching off, at most 5
connections to the database), bound as `REVIEW_HYPERDRIVE` in `wrangler.toml` for production only.
Off until that binding is published: until then the three reserved sign-ins are refused (503).
A login that does not answer within about 10 seconds is refused the same way.

Reserved sign-ins: office `store.reviewer@theconts.com`; cleaner `EMP-9001`; technician `EMP-9002`.

## Switch it on

The normal way is the Actions workflow **Build the store review copy** (`.github/workflows/review-copy.yml`): it uses
the connection string and Cloudflare token GitHub already holds, so nobody pastes anything.

Steps marked (owner) need the owner's hands.

1. Merge and publish the app as usual. Nothing changes yet. There is no migration.
2. Actions > Build the store review copy > Run workflow, `mode` = `plan`. It changes nothing, and says what is missing.
   From a terminal: `gh workflow run review-copy.yml -R Houzs-IT/Conts-ERP -f mode=plan`.
   - `Cloudflare token: may create Hyperdrive configs` is what step 3 needs. Otherwise (owner) add the account
     permission **Hyperdrive: Edit** to the token stored in the secret `CLOUDFLARE_API_TOKEN` (Cloudflare dashboard,
     API tokens), and plan again.
   - Only if it prints `Not set yet: the repository secret ...`, make exactly the ones it names, on a Mac where `gh` is
     signed in (nobody thinks one up or types it):
     `node scripts/review-signin-secrets.mjs REVIEW_PASSWORD REVIEW_PIN --apply`.
     It stores them as repository secrets and keeps them in `~/.conts-review/store-sign-in.txt` for steps 5 and 6.
     If it says `the present one is kept`, the copy already holds that sign-in: do not make a new one.
3. Run it again with `mode` = `apply` and `confirm` = `BUILD-REVIEW-COPY`:
   `gh workflow run review-copy.yml -R Houzs-IT/Conts-ERP -f mode=apply -f confirm=BUILD-REVIEW-COPY`.
   It builds the copy, reads it back on a new connection, makes the password of `pos_review` itself, puts it in the
   Hyperdrive config `conts-erp-review` and reads that back. The log is public: it shows no connection string, address
   or password. It ends with the three lines `wrangler.toml` needs (the id is not a secret).
4. The first time only: add those lines to `wrangler.toml` under Production (not under `env.preview`) and merge. The
   merge publishes the app.
5. (owner) Sign in at erp.theconts.com with each of the three sign-ins and look around. Sign out.
   For the steps in the store note:
   - Payslip: sign in as the cleaner, open Pay, pick last month in the Month box, then Save payslip as PDF. It is an
     invented, paid slip for Demo Cleaner (the current month shows only an estimate).
   - Owner statement: sign in as the office account, open Owners, open an owner, press Generate statement (or
     Statement PDF once it exists). No statement is stored in the copy; it is built from the invented stays and bills.
6. (owner) Put the three sign-ins in App Store Connect (App Review Information) and Play Console (App access).

If a run says the app did not get the login, or the deployed app refuses a reviewer although the copy is built and the
binding is published, run the workflow again with `app_login` = `new`. Nothing needs publishing for that.

By hand on a Mac, only if Actions cannot be used: double-click `scripts/review-setup.command`. It asks for the admin
connection string and the passwords, and builds the copy only; the app's login comes from the workflow.

The login `pos_review` may hold at most 10 connections at once (Hyperdrive uses at most 5), so nobody knocking on the
reviewer's address can take the ones real staff need; past that the reviewer is told the server is busy. The limit is
on the database login; the pooler's own limit on client connections is shared by every login and is not changed by
this.

An earlier version connected with a Pages secret, `REVIEW_DATABASE_URL`. The app no longer reads it. Delete it if it
is there: `npx wrangler pages secret delete REVIEW_DATABASE_URL --project-name theconts-os`.

To switch it off: remove the `REVIEW_HYPERDRIVE` block from `wrangler.toml` and merge.
To remove it altogether: then `npx wrangler hyperdrive delete <id>` and, as the database admin,
`drop schema review cascade; drop role pos_review;`.

## Keeping the copy in step

The copy is built from the structure of `pos` as it stands, so it does not follow later migrations by itself.

- After a migration, and before each store submission: run the workflow with `mode` = `apply` again (step 3). It
  rebuilds `review` only, puts fresh dates in the invented data, keeps the sign-ins and the app's login, so nothing
  needs publishing and nothing is asked of the owner. To change the reviewer's password or PIN, delete
  `~/.conts-review`, run `scripts/review-signin-secrets.mjs` with `--apply` (step 2) and then the workflow.
- `DATABASE_URL=... node scripts/review-setup.mjs --check` lists columns the copy lacks. It compares columns only;
  a changed constraint or function also needs a rebuild.
- A screen that needs a column the copy lacks fails for the reviewer only.
- A view or function that reaches another schema is copied empty. A default, constraint or trigger that does, or
  something the script does not copy (a partitioned table, a procedure), stops the build and says so; CI
  (`store-review`) runs it on every pull request.

## What answers from the copy

My claims, field Receipts and the claim box in a repair job; Meetings and rooms; IT Support and account removal;
cleaning invoices; utility bills sent for payment. For real staff these go to another system. For a reviewer request
they are answered from the copy (`functions/_lib/review*.ts`, table `review.stand_in`), so what the reviewer sends is
kept there and reaches nobody. When the copy of the engine is switched on (below), claims, cleaning invoices and
utility bills sent for payment are answered by that copy instead. Numbers made in the app copy start with `SAMPLE-` or `RVW-`. A bill or receipt photo is not
read: the demo fills in a sample reading, always the same one for the same file and another for another file. Meeting rooms can be added and edited, meetings can repeat, and a guest
booking link made by the reviewer opens and books without a sign-in: its address is signed, so only such an address is
answered from the copy and every other guest address is handled as before. A booking there is held to the room's rules (closed
days, longest booking, how far ahead, no past times, one booking per room and time, nobody in two meetings at once);
a guest is also held to the room's usual hours and seats, which staff may go beyond, as the screens say. Figures that come from the books (owner payouts due, long-term rent,
utility payment requests, what was bought for a repair) are invented.

A copy built before this has no `stand_in` table: rebuild it (step 3) once the app with it is published.

## The copy of the supply chain engine (off until it is set up)

A second engine Worker, `conts-scm-engine-review` (`engine/backend/wrangler.review.toml`, entry
`engine/backend/src/review/`), with a database project, Hyperdrive, KV, bucket and sign-on secret of its own. It has no
scheduled jobs. It answers mail, AI reading, maps, the Hinlim stock list and its own calls back to the app itself, and
reaches nothing but the REST API of its own project. It serves only once its database login, marker table and key are
proved, and never with a setting of the live engine beside its own. Its service key may be a JWT `service_role` key or
an `sb_secret_` key, never a publishable one.

The app uses it for a reviewer request only when all three of `REVIEW_SCM_ENGINE_API`, `REVIEW_SCM_ENGINE_SITE` and
`REVIEW_SCM_ENGINE_SSO_SECRET` are set, on https, and each differs from the live engine's. The secret has the same value
as the copy Worker's `REVIEW_SSO_SECRET`. With them, the reviewer also has claims (both My claims entries), Supply
chain, Service cases, Projects, Mail Center and the ledger, all from the copy. Staff requests are not affected.

That copy starts with the app copy's sample buildings, owners, units and repairs. When the reviewer adds or changes one,
the app sends its own list across before it asks about a claim or a bill (`functions/_lib/reviewRows.ts`), so a job
just picked up or reopened, or a new unit, is known there too. On the Unit report, what is
recorded and paid to owners is read from that copy.

The copy's screens site also needs the Pages variable `DEMO_COPY` = `1` beside its `API_ORIGIN`. With it, printed
delivery and packing-list codes carry the copy's own address, and every no-login link (scan, portal, survey, calendar,
client list) opens a page saying this is a demo copy. Never set it on the live or staging screens site.

### Switch the engine copy on

Do the steps in order. (owner) needs the owner's account or approval; (IT) is whoever manages the Cloudflare and
database accounts; (developer) is someone signed in to GitHub. Only step 2 is done in a dashboard: GitHub does the
rest. Never put a value from this list into the repository.

1. (developer) Merge, let the app publish, then rebuild the app copy (**Switch it on**, step 3). Until step 5 nothing
   else changes for anyone.
2. (IT) Two things:
   - Edit the Cloudflare token already stored in the secret `CLOUDFLARE_API_TOKEN` (Conts ERP account) so that it has,
     all at account level: **Hyperdrive: Edit**, **Workers KV Storage: Edit**, **Workers R2 Storage: Edit**,
     **Workers Scripts: Edit** and **Cloudflare Pages: Edit**. Editing a token keeps its value.
   - Create a free database project that holds nothing else. Set the repository secrets
     `REVIEW_ENGINE_DATABASE_URL`, `REVIEW_ENGINE_PROJECT_REF`, `REVIEW_ENGINE_APP_PASSWORD` and
     `REVIEW_ENGINE_SERVICE_KEY` ([what each is](STORE-REVIEW-ENGINE-DATA.md#running-it)).
3. (developer) Actions > **Build the engine store review copy**: `mode` = `plan`, then `mode` = `apply` from `main` with
   `confirm` = `REBUILD THE ENGINE REVIEW COPY`. It makes the schema, the invented data, the `review_app` login and the
   marker the Worker asks for, and sets which schemas the project's REST API serves.
4. (developer, with the owner's approval to publish) Actions > **Publish the engine store review copy**: `mode` = `plan`
   first. It changes nothing and says, one line each, which token permissions and secrets are missing. Then
   `mode` = `apply` from `main` with `confirm` = `PUBLISH THE ENGINE REVIEW COPY`. It:
   - makes or finds, by name, the Hyperdrive config `conts-scm-engine-review` (caching off, 5 connections, login
     `review_app`), the KV namespace `conts-scm-engine-review` and the bucket `conts-store-review`;
   - publishes the Worker `conts-scm-engine-review` and sets its secrets (it makes `SESSION_SIGNING_KEY` and
     `REVIEW_SSO_SECRET` itself);
   - makes the Pages project `theconts-scm-review` and publishes the screens, with the Worker as `API_ORIGIN` and
     `DEMO_COPY` = `1`;
   - sets `REVIEW_SCM_ENGINE_SSO_SECRET` on `theconts-os`, the same value as the Worker's `REVIEW_SSO_SECRET`. It is
     the only thing it writes there;
   - checks that the Worker answers, and prints the two lines of step 5.
5. (developer) Add the two printed lines, `REVIEW_SCM_ENGINE_API` and `REVIEW_SCM_ENGINE_SITE`, to the root
   `wrangler.toml` under Production `[vars]`, in a reviewed change, and merge. The merge publishes the app, which also
   picks up the secret.
6. (owner) Try it, on an Android phone and an iPhone, with each of the three sign-ins:
   - **Office:** open Supply chain, a sales order, Mail Center and My claims.
   - **Office, reporting a chat message:** Menu > Dream Crafter > Projects > Finances > List, tap **Demo home fair**,
     scroll to the bottom to Chat. **Report message** and **Report this person** are under Demo Colleague's message. The
     list shows this year's projects only, so build the copy again if the year has changed since it was built.
   - **Cleaner:** hand in a receipt (Receipts > Hand in a receipt or bill).
   - **Technician:** Jobs, open the job marked Open to pick up, **Pick up this job**, **Add the invoice**, choose a photo,
     check the amount, fill in the bank details, **Hand in**. The claim's number shows under Receipts.
   - **Office, paying owners for last month.** Locking needs a computer; the rest is on the phone:
     1. On a computer, Unit report: choose last month and, in the Whole column row, press **Lock** under Income,
        Cleaning, Utilities, Add. ded., Misc and O2. The phone only shows how many are locked.
     2. On the phone, Menu > Owners, open an owner, **Generate owner statement**, then **Back to statement** and
        **Mark final**. Do the same for each of the other owners. (The phone's menu has no list of all statements.)
     3. Wait a few seconds: once every owner is final the month is recorded in the books by itself. Nothing is pressed.
     4. Menu > Unit report, choose last month. A line reads "not paid yet". **More > Paid**, tick units, keep SAMPLE BANK,
        press **Paid** and **Paid** again to confirm. The units then show Paid with a voucher number.

If a run of step 4 stops half way, run it again: what exists is found by name and kept. Staff are not affected by a
half-done run; only reviewer requests read the sign-on secret. The secret is kept from run to run; `sso` = `new`
replaces it on both sides, after which **Deploy Property OS** must be run so the app picks it up.

Before each store submission, run steps 1 and 3 again (fresh dates) and step 6. After the engine's code changes, run
step 4 again: nothing else publishes the copy. A free database project that has been
idle may be paused: restore it first. Nothing keeps it awake.

To switch it off: remove `REVIEW_SCM_ENGINE_API` or `REVIEW_SCM_ENGINE_SITE` from `wrangler.toml` and publish the
app. The reviewer is then as without
the copy of the engine.

Checked on one machine only, with a local Postgres, a local REST server, `wrangler dev` for the Worker and both sites,
and a 390 by 844 browser. The publish workflow has run only against a stand-in for Cloudflare on this machine
(`src/lib/storeReviewEnginePublish.test.mjs`). Not tried: the workflow on GitHub, a hosted database project, the hosted
Worker, Hyperdrive, KV, bucket and screens site, the installed apps and real phones.

## What the reviewer does not have

The AI Connector (not shown to the review account), import, Demo mode. Integrations and system health open to look at
only. Password, PIN and two-step changes are not made: the screen says the demo sign-in is kept as it is. Without the
copy of the engine (above), also Supply chain, Service cases, Projects, the ledger and Mail Center. No email, WhatsApp,
push, booking channel, calendar import, IT Hub, video call, HR or AI call is made: none of those keys are given to a
reviewer request and `fetch` refuses, the copy of the engine being the one address allowed when it is set. No
background job runs for it.

Channel prices for the reviewer always use the built-in default shares (Airbnb 12%, Booking.com 18%, Agoda 16%)
and commissions, not what Settings > Pricing says on either side.

Files the reviewer uploads go under `store-review/` in the same R2 bucket; delete that prefix whenever you like.
