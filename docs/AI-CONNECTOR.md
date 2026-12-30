# The Conts ERP AI Connector: what staff can ask it to do

The AI Connector is an MCP server inside The Conts ERP. It reads whatever the signed-in person may read, and it
proposes changes. It never acts on its own.

How a change happens, every time:

1. The AI calls a `propose_*` tool. Nothing is written. The ERP reads the record as that person, through the ERP's own
   page, and answers with every field before and after, plus a confirmation id.
2. The person says yes in the chat, and the AI calls `confirm_action`.
3. A **normal** action runs there and then. A **high** action does not: `confirm_action` only arms it. It appears on
   that person's own approval page in the ERP (System > AI Connector), where they click Approve within 24 hours.
4. The write goes through the ERP's own route, as that person, with their own permissions and company scope checked
   again, and the whole thing is written to the audit trail with `via: ai_connector`.

## Owner decision, 22 December 2026: open everything

Until 22 December 2026 six groups of work were refused outright, so staff still had to do them by hand. The owner
asked for all six to be opened. They are now proposable, **each one at high tier**, so each waits for the person's own
Approve in the ERP:

| What | Examples |
| --- | --- |
| Removals | an expense, a utility bill split, a cleaning job's price, a maintenance job, an owner and their adjustments, a saved reply, a guest merge, a unit, a building, a department, a meeting |
| Accounts, roles and access | create and change a user, access and category access, the org chart, invites, a door code or pass key |
| Messages to guests and owners | sending an owner statement, a guest review request, an IT support ticket and its replies, every Meetings write (the hub emails everyone invited) |
| Job sign-off | completing a maintenance job and setting the items on it |
| Money | payouts, statements, the Airbnb reconciliation, expenses and utility bills, payables, payment vouchers, purchase invoices, payroll, penalties, holidays, working hours, cleaning prices and invoices, pricing and rates, an owner's payout bank account |
| Imports and bulk runs | the reservations import, the host platform import, the service price import, the channel syncs |

Three rules hold all of it together.

### 1. One red line that nothing can lift

`functions/_lib/mcpOpenActions.ts` names the addresses that can never be opened, whatever any other file says:
signing in, two-step codes, password and PIN changes on the person's own account, device pairing and provider OAuth,
signing in as someone else, public and portal and machine addresses, the ERP's own AI, the AI Connector's own switches
and approvals, and the address that reveals a full identity number. `mustNeverOpen` is checked when the catalogue is
built, again by the write fence, and again on every request that arrives. An override cannot lift it and a rule
marked `open` cannot lift it.

### 2. A removal shows the row first

`functions/_lib/mcpRemoval.ts`. A removal is proposed only where a page reads the row back. The row is read as the
person, its own fields are stored on the proposal, and the approval card shows:

- **This takes away:** what goes, in plain words.
- Whether it is gone for good or the record itself stays.
- Every field of the row as it is now.

At Approve the row is read again. Gone, or changed by somebody else, and nothing is done. Where no page reads the row
back, the removal stays shut and says so (`REMOVALS_WITH_NO_READABLE_ROW`).

### 3. A password, PIN or door code is typed by the person

`functions/_lib/mcpTypedSecret.ts`. The AI never sends one. A proposal body carrying a password, PIN, token, code or
an account number is refused outright, so the pending row, the audit trail and the AI app's own copy of the summary
never hold one. The approval card shows the field with its own label, Approve stays switched off until what is typed
fits, and the typed value fills the route's own key for that one write and goes nowhere else. Where the ERP's own
answer can carry a PIN, a code or a reset link, the AI app is told the status and the record id only.

## One record, one page to read it first (owner, 23 Dec 2026)

A route that names ONE record and touches an account, its access, its password or its PIN may only be opened when a
page reads that record back, so the person sees whose account it is before they approve. The check is in the catalog
itself (`applyWriteRules`, `NO_RECORD_PAGE_REASON`), not in the data file, so it cannot be lifted by adding an entry:
giving a renovation worker app access or a new PIN, and changing a position inside a department, are shut for exactly
this reason, because no page lists those rows. A cleaner's or technician's new PIN and a user's reset link are shut too:
they are shown only on the ERP screen, so made through an AI app they would reach nobody.

The same rule decides which row a removal card shows: the one the address names LAST. A visit window on a maintenance
job is its own row with no page of its own, so that removal is shut too, rather than showing the job above it.

## Deletes rows with no card to show them (owner, 23 Dec 2026)

An opened route whose handler deletes rows is shut again unless it carries a removal card, or `mcpWriteOverrides.ts`
vets exactly those tables with a reason. The person approving would otherwise never see what disappears: the plainest
case, `PUT /api/leaves/holidays`, deletes every national holiday that is not in the list the AI sends. The check is in
`mcpCatalog.ts` `applyWriteRules`, so a route opened later cannot slip past it, and the reason the person reads is
`UNCARDED_DELETE_REASON` in `mcpOpenActions.ts`. Giving one of these a removal card, or an override that names its
tables, opens it again; weakening either is not the way. These 33 went shut this way:

CLOSED BY THE 23 DEC RULE:
- `POST /api/housekeeping/assign-building`
- `POST /api/housekeeping/cleaners/:id/access`
- `PUT /api/housekeeping/unit-prices`
- `POST /api/tasks/bulk-assign`
- `POST /api/airbnb-recon/decisions`
- `POST /api/airbnb-recon/undo`
- `POST /api/expenses/utilities`
- `POST /api/owner-close/unlock`
- `POST /api/statements/generate`
- `POST /api/statements/unlock-final`
- `POST /api/pricing/batch`
- `PUT /api/rates`
- `PUT /api/leaves/holidays`
- `POST /api/penalties`
- `PUT /api/penalties/:id`
- `PUT /api/working-hours`
- `POST /api/maintenance/issues/:id/complete`
- `PUT /api/maintenance/issues/:id/items`
- `POST /api/maintenance/technicians/:id/access`
- `POST /api/reservations`
- `POST /api/reservations/import`
- `PATCH /api/departments/:id`
- `PUT /api/departments/:id/category-access`
- `POST /api/import/hostplatform`
- `POST /api/import/hostplatform-api`
- `POST /api/integrations/:provider/sync`
- `POST /api/integrations/channex/full-sync`
- `POST /api/integrations/sync`
- `POST /api/users`
- `PATCH /api/users/:id`
- `PUT /api/users/:id/access`
- `PUT /api/users/:id/category-access`
- `PUT /api/users/access`

**Reopened as its card lands.** A route leaves that list only by gaining a card that names what goes, never by
relaxing the rule above. Done (17 of the 34 are open again, 17 stay shut): `PUT /api/leaves/holidays`, `PUT /api/working-hours` and `PUT /api/users/:id/access`
(24 Dec 2026). The first carries the whole-set
card: `RemovalRule.set` in `mcpOpenActions.ts` pairs the rows the read gives with the list the write sends, and
`removalSetCard` names every row the sent list leaves out, with its own fields. `scope` keeps the rows the handler
never touches out of it (a holiday belonging to one state; an area a person gets from their position). The grid names
every row its `removed` list drops; the permissions card names each area the person holds in their own right that the
change takes off them, and says they fall back to their position or department.

Five more were reopened on 24 Dec 2026 because what they clear is the person's own sign-ins, or the extra desk roles
a position carries: `POST /api/users`, `PATCH /api/users/:id`, `POST /api/housekeeping/cleaners/:id/access`,
`POST /api/maintenance/technicians/:id/access` and `PATCH /api/departments/:id`. The first four are written down in
`mcpWriteOverrides.ts` as "internal recompute", exactly as the sibling PATCH routes already were, and each card says
in plain words that the person is signed out everywhere and must sign in again. No page lists a sign-in session, so
words are the only honest way to show that one, and the record's own fields stay marked as staying.

Eight more were reopened on 24 Dec 2026 without a card, because what they clear they write again in the same save,
which `mcpWriteOverrides.ts` says in the repo's own two words: the automatic jobs a new or imported stay plans
(`AUTO_JOBS`, as its sibling routes already were), a penalty's own lines, the one cost line a job sign-off writes, a
person's or a department's category choice, and a unit's own price for a service. Each reason says what the person
sees on the card instead.

`POST /api/statements/finalise` is written down there too (28 Dec 2026). From November 2026 a unit that is short
carries its balance to its next open month, as a charge the system writes; when the month is unlocked and made final
once more, that one charge is written again from the new figures. The first time there is nothing to replace, so the
card's trial run lists the new charge like any other record; after that, the card says that rows of its own are
rewritten.

Sixteen of the 34 cannot be shown at all and stay shut for that reason, each written down with it in
`CANNOT_BE_CARDED` (`mcpOpenActions.ts`): the workbook import, the three channel syncs, the bulk assigns, the finance
runs whose deletions are decided inside the transaction (the Airbnb reconciliation, the owner-close and final
unlocks, the statement run, the utility bills), the whole-set replaces with no page to read them back (a job's items,
the channel markups, the permissions chart). `POST /api/users/:id/security` makes seventeen: the owner shut it on its
own account.

The difference a card makes is plainest in one pair: `PUT /api/users/:id/access` is open, because its card names every
permission it takes off one person, while `PUT /api/users/access`, which does the same to many people at once, stays
shut, because nothing could show whose access is going.

`POST /api/users/:id/security` is shut on its own account as well (owner, 23 Dec 2026): it clears someone's two-step
verification and puts a temporary password on their account, and that password is masked out of the reply, so it
reaches nobody and the account is locked with no way to open it from here. Reopening it means one line in
`mcpOpenActions.ts` and a way to hand the password over.

## What stays shut, and why

- Anything on the red line above.
- An account route that names one record with no page to read it first (above).
- A removal with no page that reads its row (cancelling a whole run of cleaning jobs, a photo on a job, one position
  inside a department, a visit window on a job, a list of employees at once).
- Setting a unit up on Channex: it also empties the channel queue and the call log for every unit, with nothing that
  can be shown first.
- Field app routes: the ERP's own handlers refuse anyone but the cleaner or technician whose job it is, so a desk
  account could never run them.
- File uploads, demo mode, and machine feeds.
- Any route that takes any field at all (the company settings, the payroll rules, the cleaning price table): no card
  could name what would change, and the fence would admit every key there is. See D2 below.

## Defects found by calling the connector (24 Dec 2026)

Each was found by calling the live connector as a staff member and comparing what the card or the description says
against what the handler does. One entry per fix.

### D1 — the tool description said deletions were impossible while 38 were offered

`list_write_actions`'s own description, the text an AI reads to decide what it may do, said "Nothing is ever deleted,
removed, hidden or archived through the AI Connector". The same tool listed 277 proposable actions, 38 of them
removals: `owners_delete`, `units_delete`, `properties_delete`, `suppliers_delete`, `reservations_payments_delete`,
`penalties_delete`, `payroll_advances_delete`, `attendance_delete`, `access_credentials_delete` and the rest. The
connector's own instructions in `mcpServer.ts` carried the same sentence in capitals.

This is worse than a wrong card: an AI that had read it would not have warned the person that approving
`owners_delete` destroys an owner record. The 38 are real screen actions and stay open — closing them only sends staff
back to doing the same thing by hand with no card at all. What changed is the sentence: it now states how many
removals are offered, that every one of them is high-risk, and that the row's own field values are read and shown on
the approval card first. The number is read off `CATALOG` on every load and never written by hand, and
`src/lib/mcpCatalog.test.mjs` fails if the description and the catalogue ever part company again.

### D2 — three actions took any field at all, so no card could name what would change

`housekeeping_clean_prices_create` (`POST /api/housekeeping/clean-prices`), `payroll_rules_set`
(`PUT /api/payroll/rules`) and `settings_set` (`PUT /api/settings`) each carried a field list of `any`, and the
connector offered all three at high tier. Two of the three are the payroll rules and the company settings.

Two things were wrong at once. An action whose field list is `any` cannot produce an honest before -> after: a `PUT`
puts every field the message leaves out back to its default, so the card could show one line changing while the
handler quietly reset the rest. And `bodyAllowed` returns `true` for every key there is when the field list is `any`,
so the fence - the part of the design that admits only the body keys the entry names - was wide open on all three.
`PUT /api/settings` writes `security.require2faDepartments`, which is two-step sign-in.

Underneath both sat the real fault: all three were written `excluded` in `mcpCatalogData.ts`, each with the reason its
own security review had given, and `applyWriteRules` was turning that into `high` because the route had a line in
`OPEN_RULES`. An open rule was silently overriding a written exclusion.

`applyWriteRules` now shuts any route whose field list is `any`, whatever `mcpCatalogData.ts` or `OPEN_RULES` says,
and shows the route's own written reason where it has one. The three keep their `OPEN_RULES` lines, so the guard - not
the absence of a rule - is what holds them, and writing the fields out one by one is what reopens them. The general
rule was not relaxed for anything: nothing offered anywhere now takes an un-narrowed body, and the test asserts that
over the whole catalogue rather than for these three by name.

## Switches

Nothing is on until management turns it on, in System > AI Connector: one switch per module
(`mcp.write.<module>`), plus `mcp.write.high` for every high action, plus the main "Allow AI actions". A high action
needs both its module and the high switch, at proposal and again at Approve.

### How many rows one lookup reads

A lookup with `all_pages` stops at 5,000 rows or 50 pages and says so when it stopped early. The Dream Crafter connector
stops at 2,000 rows or 40 pages.

### No daily ceiling on actions (25 Dec 2026)

There is no limit on how many actions a person may confirm in a day, normal or high-risk. It was 30 normal and 10
high-risk per person per 24 hours; the owner asked for it to go. It is removed, not set to a very high number.

What still holds each action back:

- the person's yes in the chat, every time; Approve in the ERP for every high-risk action and anything sent outside
- each yes or Approve does one action, once; a proposal lapses after 10 minutes, an approval after 24 hours
- the switches, the closed actions, the removal cards and the red line

Lookups have no daily limit either (it was 3,000 in 24 hours). One limit stays: 60 connector calls a minute per person
(`mcpMore.ts`), against a runaway loop. Proposing and confirming are connector calls too, so they count toward it.
The Dream Crafter connector is separate and follows the same rule (`DREAM-CRAFTER-AI-CONNECTOR.md`).

## Bulk actions list the records first (25 Dec 2026)

Some opened actions work out for themselves what they write (a payout, a payroll run, a cleaning plan, a new price for
many units), so their card could only say what was sent. For 20 of them (`PREVIEWED`, `functions/_lib/mcpCatalog.ts`)
the connector now does a trial run first: the action's own handler runs as the person, inside one database transaction
that is always rolled back, and the card lists every record it would change, before and after, in the chat and on the
approval page. At Approve it is worked out again, and the real run is kept only when it changes exactly those records.

- It opens nothing. An action that was shut stays shut.
- During a trial run nothing can leave: calls to other systems, storage, emails and messages are refused.
- Where the list cannot be made (the action reaches another system or sends something, or it changes more than 200
  records) the card says why and shows what is sent, as before.
- If the ERP refuses, or nothing would change, or rows would be deleted that nobody vetted, it is not proposed.
- Amounts, bank numbers and guest contacts in the list are masked for the person's role, as in every reading.

`get_file` also gives the screens' own exports (`report:reservations`, `report:expenses_report`, `report:statement`)
to a person whose role sees the amounts and guest contacts in them. The payouts bank file is blocked.

Checked by `src/lib/mcpPreview.test.mjs` and, on a throwaway database, `scripts/api-checks/mcp-preview.mjs`.

## Where the code is

| File | What it holds |
| --- | --- |
| `functions/_lib/mcpCatalogData.ts` | one entry per write route under `functions/api` |
| `functions/_lib/mcpCatalog.ts` | the rules: the red line, the open rules, tiers, the fence, where a request may land |
| `functions/_lib/mcpOpenActions.ts` | what is open and why, what can never be, and what stays shut |
| `functions/_lib/mcpRemoval.ts` | the removal card |
| `functions/_lib/mcpTypedSecret.ts` | the typed password, PIN or code |
| `functions/_lib/mcpChange.ts` | propose, confirm, approve, run |
| `functions/api/ai-connector/approvals/` | the approval page's own routes |
| `src/pages/AiApprovals.tsx` | the approval page, on the desk and on the phone |

## Reporting a wrong number (`report_wrong_answer`)

When a number a person sees in the ERP disagrees with the number the AI gave, the AI calls `report_wrong_answer` with the
question and both numbers. It files one IT Support request and changes nothing in the ERP, so it has no confirm step.
Who reported it comes from the sign-in, never from the AI. The same report twice in a Malaysia day returns the first
request; a person may file 20 in 24 hours. Without the hub settings (`IT_HUB_URL`, `IT_HUB_API_KEY`) it says IT must set
the hub key and records the attempt.

Migration 0536 adds `mcp_feedback` (one row per report) and four call-log fields: `question_redacted`, `metric_ids`,
`error_class` and `client_version`. Tokens, emails, IC, phone and account numbers and amounts are removed from the
question before it is stored; a name typed into a question or search is not. The text is cleared after 180 days by the
daily job. Until 0536 is applied the log is written as before and the tool says it is not set up yet.

## The drill (26 Dec 2026)

`src/lib/mcpDrillMatrix.test.mjs` (The Conts) and `engine/backend/tests/mcpDrillMatrix.test.ts` (Dream Crafter) take
every open action from the catalogue through each way it can go wrong: no permission, a switched-off part, a record that
is gone or was changed meanwhile, a second yes, a late yes, a refusal by the ERP, a failure half-way, wrong or missing
fields. A stand-in answers; nothing real is read, written or sent. An action added later is drilled at once, and one the
test cannot drive fails it: give it a sample in `SAMPLES` rather than leaving it out.

A whole-list replace (`removal.set`) names its list with `list`, the rows it is asked to remove with `named`, and what it
saves with `saves`. The card shows both what goes and what is saved, and refuses a row it cannot show.

## Security review (26 Dec 2026)

Each line is the class of problem and the rule that closes it. A new route, tool or file kind has to keep to them.

| Class | Rule now | Where |
|---|---|---|
| A field that decides who can sign in was changeable | The email an account signs in with is on the red line, field by field; no switch or approval opens it. The rest of the account stays open | `NEVER_FIELDS` in `mcpOpenActions.ts` |
| Record text was marked by field name, so a new name went unmarked | Text is marked by where it sits in the answer: everything between ⟦ and ⟧ is from a record. Only a tool's own sentences at the top of its own answer are not | `markQuoted` in `mcpRedact.ts` |
| Ending sessions left connected AI apps alive | `revokeSessions` ends AI connections too, so every caller does. A person changing their own password ends everything but the browser they are on | `auth.ts` (`keepOnlyThisSession`) |
| A file was opened by the area it hangs on, whatever it was | The kind of file decides together with what it is attached to; lists use the same rule | `fileAccess.ts` |
| Heavy reading was invisible | Management gets a notice, once per person a day. Nothing is limited (the daily limits stay removed) | `mcpReadAlarm.ts`, migration 0538 |
| How long a refusal took depended on the account | The same work is done with or without an account | `verifyPassword` |
| Password work factor | New passwords and PINs take six rounds. Old ones keep working and are strengthened when next changed | `hashPassword` |
| Wrong PINs punished the worker, not whoever typed them | The connection is stopped first; the account only after four times as many, and never for a connection its owner has used | `pinLock.ts` |

Taking the release back: a password or PIN set after it cannot be read by the code before it. Those people would need a
reset; everyone else is unaffected, because old ones are not rewritten at sign-in.

## Words on the card

What a person reads (chat card, approval page, refusals, results) is written in the screens' own words: field labels, status
words, money as RM, dates as the screens show them, names instead of ids where the record can be read. The words are in
`functions/_lib/mcpWords.ts`; codes (action ids, field keys) travel in separate fields of the answer.
`src/lib/mcpWords.test.mjs` walks every open action and fails on a code in a card.

## What a figure means (`metric_definition`)

One read tool, open to every connected person, that says for each figure of the quick answers what it means, how it is
worked out, where it is read from, how fresh it is and who looks after it: occupancy, earnings, money owed to
us, what we owe, vacancy, reservation pace, cancellations, channel mix and the owner statement. The entries are in
`functions/_lib/mcpMetrics.ts`, each naming the code it was written from (`computedIn`); change the calculation and
change the entry in the same request. A figure that is not listed answers "not defined", and the question is kept with
the unanswered help questions under System, AI Connector.
