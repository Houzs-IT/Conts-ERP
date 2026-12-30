# The store review copy: the supply chain screens' data

The supply chain and mail screens are served by the engine, so their demo data lives in a database of the engine copy's
own, apart from the app copy in [STORE-REVIEW.md](STORE-REVIEW.md). Until that database exists and the copy's Worker is
set up, those screens stay closed to the store reviewer, as before. Nothing here changes what staff see.

## What is built

`scripts/review-engine/build.mjs` builds it:

- the structure the repository's migrations make (no rows are taken from anywhere else, apart from a few fixed pick
  lists those migrations insert);
- invented rows (`seed.mjs`): each phone screen listed in `screens.mjs` opens on a record for the reviewer, and both My
  claims entries have receipts and requests for the office, cleaner and technician sign-ins. Dates count from the day it
  is built, so build it again before a store submission;
- the same buildings, owners, units and repairs as the app copy (one list in `scripts/lib/review-seed.mjs`; `npm test`
  fails if one the app copy shows is missing here). What the reviewer changes later the app sends across itself, to
  `/api/review-rows` on the copy's Worker (the live engine has no such address), and the answer brings back the utility
  bills' payment requests, so Utility bills shows them as finance has them;
- one chat note by Demo Colleague on the exhibition project Demo home fair (`DEMO-004`), so the reviewer sees
  **Report message** and **Report this person** under it. Renovation projects have no chat;
- what recording and paying owners needs in the books: the two suppliers owed, the accounts their bills and vouchers
  post to, and one invented bank to pay from.

## Running it

Actions, **Build the engine store review copy**. Mode `plan` rehearses the whole build on the job's own throwaway
Postgres. Mode `apply` runs from `main` only, needs the phrase `REBUILD THE ENGINE REVIEW COPY`, empties the copy and
builds it again.

**A failed apply leaves the copy closed until it is run again.** The build empties the copy before it fills it, and the
mark the copy's Worker asks for is written last. A failure before that point (building the structure, or the rehearsal on
the job's own Postgres) leaves the previous copy as it was. So do not apply just before a review is due to start.
The statements are sent 200 to a message: as of 30 Dec 2026, 5,891 statements and the invented rows took 98 s into an
empty database and 113 s as a rebuild, through a proxy adding a 200 ms round trip to a local Postgres (not tried
against a hosted project).

| Secret | What it is |
|---|---|
| `REVIEW_ENGINE_DATABASE_URL` | the admin login of the copy's own database project |
| `REVIEW_ENGINE_PROJECT_REF` | that project's ref; the address must belong to it |
| `REVIEW_ENGINE_APP_PASSWORD` | the password of the `review_app` login the copy's Worker uses (24 or more letters, digits, `-` or `_`) |
| `REVIEW_ENGINE_SERVICE_KEY` | that project's `service_role` or `sb_secret_` key, for the publish workflow only; never another project's |

Take the address from the project's **Session pooler** string (the direct address may not be reachable from GitHub).

It refuses the live and staging projects, any project other than the named one, and a database holding tables it did not
make.

The engine reads the schemas `public` and `scm` through the project's REST API. After an apply the script asks for that
itself (`alter role authenticator set pgrst.db_schemas`, then `notify pgrst`;
[Supabase's note](https://supabase.com/docs/guides/troubleshooting/pgrst106-the-schema-must-be-one-of-the-following-error-when-querying-an-exposed-schema)).
This overrides the dashboard's Exposed schemas; `alter role authenticator reset pgrst.db_schemas` undoes it. Tried with
a local PostgREST only, **not on a hosted project**: the publish workflow's `plan` says whether both schemas answer, and
if not, add them under Exposed schemas in the project's API settings.

## Checking it with the running engine

On a machine with Postgres 16, PostgREST, Google Chrome (`CHROME` names another binary) and the packages installed
(`npm ci` at the root, in `engine/backend` and in `engine/frontend`):

```
SCRATCH_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/review-engine/screens-check.mjs
```

It builds the copy and the engine's screens locally, signs in as the reviewer and checks, in turn:

- each screen's own list call answers with at least one row;
- the app's own menu filter, given what the server says about the reviewer, hides none of the listed screens;
- each screen, opened in a frame in a 390 by 844 browser, shows its invented record and no refusal, failure or empty
  message (`WALK` in `screens.mjs`; the calendar's tabs too);
- a utility bill and a repair receipt for a unit other than the first are accepted, and one month's owners are recorded
  and paid with both vouchers posted.

`scripts/review-engine/app-check.mjs` takes the same variable and runs the app in review with the engine copy on. It
hands in receipts for a sample job, a job just picked up and a job reopened, adds a unit and hands in a repair receipt
and sends an electricity bill for it, withdraws, resends and rejects that bill's request, reads two receipt photos, and
deletes and re-adds a unit under the same number. It needs the app and the
engine installed, `openssl`, and nothing hosted.

The screens check does not look at every tab or panel of a screen, and the map itself needs a map key the check does
not have. A new
phone screen must be added to `screens.mjs` and given a row in `seed.mjs` (`npm test` fails until it is listed). The
Hinlim stock list comes from an outside service: the check answers for it with an invented line, as the copy's Worker
must. `WALK_OUT=<folder>` keeps each screen's words and picture.
