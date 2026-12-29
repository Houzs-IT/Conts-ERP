# The store review copy: the supply chain screens' data

The supply chain and mail screens are served by the engine, so their demo data lives in a database of the engine copy's
own, apart from the app copy in [STORE-REVIEW.md](STORE-REVIEW.md). Until that database exists and the copy's Worker is
set up, those screens stay closed to the store reviewer, as before. Nothing here changes what staff see.

## What is built

`scripts/review-engine/build.mjs` builds it:

- the structure the repository's migrations make (no rows are taken from anywhere else, apart from a few fixed pick
  lists those migrations insert);
- invented rows (`seed.mjs`): every phone screen has something to show, and both My claims entries have receipts and
  requests for the office, cleaner and technician sign-ins. Dates count from the day it is built.

## Running it

Actions, **Build the engine store review copy**. Mode `plan` rehearses the whole build on the job's own throwaway
Postgres. Mode `apply` runs from `main` only, needs the phrase `REBUILD THE ENGINE REVIEW COPY`, empties the copy and
builds it again. Run it again before a store submission so the dates are current.

| Secret | What it is |
|---|---|
| `REVIEW_ENGINE_DATABASE_URL` | the admin login of the copy's own database project |
| `REVIEW_ENGINE_PROJECT_REF` | that project's ref; the address must belong to it |
| `REVIEW_ENGINE_APP_PASSWORD` | the password of the `review_app` login the copy's Worker uses (24 or more letters, digits, `-` or `_`) |

It refuses the live and staging projects, any project other than the named one, and a database holding tables it did not
make. In the project's API settings, the schemas `public` and `scm` must be exposed (the engine reads them through the
REST API).

## Checking it with the running engine

On a machine with Postgres 16, PostgREST and the engine's packages installed (`npm ci` in `engine/backend`):

```
SCRATCH_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/review-engine/screens-check.mjs
```

It builds the copy locally, signs in as the reviewer and calls each screen's own list with its default filters: each
must answer with at least one row. A new phone screen must be added to `screens.mjs` and given a row in `seed.mjs`
(`npm test` fails until it is listed). The Hinlim stock list comes from an outside service: the check answers for it
with an invented line, as the copy's Worker must.
