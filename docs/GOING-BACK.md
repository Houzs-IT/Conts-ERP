# Going back to the previous version

For when a change that was just released breaks something. Checked against the release workflows on 25 Dec 2026; not rehearsed.

**Going back does not undo a database change.** A migration that ran stays applied, and the older code then runs against the newer database. First look at what the bad change added under `migrations-pg`. If the older code cannot work with it, do not go back: fix forward with a new change.

## 1. Put the previous version back (about a minute)

Needs access to the company's "Conts ERP" Cloudflare account. In **Workers & Pages**, open the part that broke:

| What is broken | Open | Then |
| --- | --- | --- |
| Main ERP: its screens or its data | `theconts-os` | **Deployments**, find the last good Production deployment, `...`, **Rollback to this deployment** |
| Supply chain: screens | `theconts-scm-live` | the same |
| Supply chain: saving, sign-in, lists, AI Connector | `conts-scm-engine` | **Deployments**, the last good version, **Rollback** |

Then open the ERP and check the page that was broken.

## 2. Take the change out of `main`

The next release publishes everything on `main` again, the bad change included. Open the bad pull request on GitHub, press **Revert**, and merge the new pull request. Keep its migration file: a file that has run is never edited or removed.

## 3. If Cloudflare's page cannot be used

On GitHub, open **Actions**, then **Deploy Property OS** (or **Deploy engine to production**), open the last green run from before the bad change, and press **Re-run all jobs**. It runs the checks again, so it takes about ten minutes. GitHub allows this for 30 days after the first run.

## Undoing a database change

Nothing does this for you. Newer files in `migrations-pg` say how to undo them in their first lines. Put that step in a **new** migration, try it on staging, then release it the normal way. If records were lost, see `docs/DR-RUNBOOK.md`.
