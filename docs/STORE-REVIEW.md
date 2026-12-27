# Store review account

Apple and Google reviewers sign in to erp.theconts.com. They see invented data kept in the Postgres schema `review`,
reached through the database login `pos_review`, which has no rights on the real tables. Real staff are unaffected.
Off until the secret `REVIEW_DATABASE_URL` is set: until then the three reserved sign-ins are refused.

Reserved sign-ins: office `store.reviewer@theconts.com`; cleaner `EMP-9001`; technician `EMP-9002`.

## Switch it on

Steps marked (owner) need the owner's hands: they use production credentials or choose a password.

1. Merge and publish the app as usual. Nothing changes yet. There is no migration.
2. (owner) Build the copy. In Terminal, in the repository:
   `node scripts/review-setup.mjs --prompt` shows the target and the plan, then
   `node scripts/review-setup.mjs --prompt --apply --confirm=BUILD-REVIEW-COPY`.
   It asks for, without showing them: the admin (`postgres`) connection string, a new password for `pos_review`
   (16 letters and digits or more; nothing else, so it can go in a connection string), the reviewer's office
   password and the 6-digit PIN. It prints `Done` only after checking that `pos_review` reaches the copy and nothing
   else; on any doubt it changes nothing and says why.
3. (owner) Give the app the login:
   `npx wrangler pages secret put REVIEW_DATABASE_URL --project-name theconts-os` and paste
   `postgresql://pos_review.<project-ref>:<that password>@<pooler-host>:5432/postgres?sslmode=require`
   (the pooler host is the one in the existing Hyperdrive connection string).
4. Publish the app once more (a Pages secret takes effect from the next deployment).
5. (owner) Sign in at erp.theconts.com with each of the three sign-ins and look around. Sign out.
   For the steps in the store note:
   - Payslip: sign in as the cleaner, open Pay, pick last month in the Month box, then Save payslip as PDF. It is an
     invented, paid slip for Demo Cleaner (the current month shows only an estimate).
   - Owner statement: sign in as the office account, open Owners, open an owner, press Generate statement (or
     Statement PDF once it exists). No statement is stored in the copy; it is built from the invented stays and bills.
6. (owner) Put the three sign-ins in App Store Connect (App Review Information) and Play Console (App access).

The login `pos_review` may hold at most 10 connections at once, so nobody knocking on the reviewer's address can take
the ones real staff need; past that the reviewer is told the server is busy. The limit is on the database login; the
pooler's own limit on client connections is shared by every login and is not changed by this.

To switch it off: `npx wrangler pages secret delete REVIEW_DATABASE_URL --project-name theconts-os` and publish.
To remove it altogether, as the admin: `drop schema review cascade; drop role pos_review;`.

## Keeping the copy in step

The copy is built from the structure of `pos` as it stands, so it does not follow later migrations by itself.

- After a migration, and before each store submission: run step 2 again (press Enter at the password questions to
  keep them). It rebuilds `review` only and puts fresh dates in the invented data.
- `DATABASE_URL=... node scripts/review-setup.mjs --check` lists columns the copy lacks. It compares columns only;
  a changed constraint or function also needs a rebuild.
- A screen that needs a column the copy lacks fails for the reviewer only.
- A view or function that reaches another schema is copied empty. A default, constraint or trigger that does, or
  something the script does not copy (a partitioned table, a procedure), stops the build and says so; CI
  (`store-review`) runs it on every pull request.

## What the reviewer does not have

Supply chain, Service cases, Projects, the ledger, Mail Center, meetings and rooms, claims, the AI Connector,
integrations, system health, import, Demo mode, password and two-step changes. No email, WhatsApp, push, booking
channel, calendar import, IT Hub, HR or AI call is made: none of those keys are given to a reviewer request and
`fetch` refuses. No background job runs for it. Screens that read the books (owner payouts due, unit ledger rent,
utility payment requests) show nothing.

Channel prices for the reviewer always use the built-in default shares (Airbnb 12%, Booking.com 18%, Agoda 16%)
and commissions, not what Settings > Pricing says on either side.

Files the reviewer uploads go under `store-review/` in the same R2 bucket; delete that prefix whenever you like.
