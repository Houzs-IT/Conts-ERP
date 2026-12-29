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
kept there and reaches nobody. Numbers made there start with `SAMPLE-` or `RVW-`. A bill or receipt photo is not
read: the demo fills in a sample reading. Meeting rooms can be added and edited, meetings can repeat, and a guest
booking link made by the reviewer opens and books without a sign-in: its address is signed, so only such an address is
answered from the copy and every other guest address is handled as before. A booking there is held to the room's rules (closed
days, longest booking, how far ahead, no past times, one booking per room and time, nobody in two meetings at once);
a guest is also held to the room's usual hours and seats, which staff may go beyond, as the screens say. Figures that come from the books (owner payouts due, long-term rent,
utility payment requests, what was bought for a repair) are invented.

A copy built before this has no `stand_in` table: rebuild it (step 3) once the app with it is published.

## What the reviewer does not have

Supply chain, Service cases, Projects, the ledger, Mail Center, the AI Connector (not shown to the review account),
import, Demo mode. Integrations and system health open to look at only. Password, PIN and two-step changes are not made:
the screen says the demo sign-in is kept as it is. No email, WhatsApp, push, booking channel, calendar import,
IT Hub, video call, HR or AI call is made: none of those keys are given to a reviewer request and `fetch` refuses. No
background job runs for it.

Channel prices for the reviewer always use the built-in default shares (Airbnb 12%, Booking.com 18%, Agoda 16%)
and commissions, not what Settings > Pricing says on either side.

Files the reviewer uploads go under `store-review/` in the same R2 bucket; delete that prefix whenever you like.
