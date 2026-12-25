# Dream Crafter AI Connector

Staff add **Dream Crafter ERP** to Claude or ChatGPT as a custom connector. The AI app can then read the
supply chain engine (`engine/`) as that person. It covers renovation projects, quotations, sales orders,
variation orders, delivery orders, invoices, purchase orders, goods received, returns, consignment, stock,
suppliers, products and service cases.

It is separate from Property OS's own AI Connector (`functions/_lib/mcp*.ts`, at `erp.theconts.com/api/mcp`),
which reads the rental side. That connector is not changed here.

## Address

| Environment | Connector URL |
| --- | --- |
| Production | `https://theconts-scm-live.pages.dev/api/mcp` |
| Staging | `https://theconts-scm.pages.dev/api/mcp` |

The screens site's `/api` proxy (`engine/frontend/functions/api/[[path]].ts`) forwards requests to the engine
Worker, and `engine/frontend/functions/.well-known/[[path]].ts` forwards OAuth discovery the same way. The
address is set by the `MCP_PUBLIC_URL` var in `engine/backend/wrangler*.toml`. The Allow screen is at
`MCP_PORTAL_SITE` (production: `https://erp.dreamcrafter.my`), or at `PUBLIC_APP_URL` if that is not set.

## Owner rules it follows

- **It reads only what the person can see.** What an employee cannot see in the system, the connector cannot
  give them. Every tool call re-enters the engine in-process as a GET that carries the person's connector token
  and a per-isolate secret header (`src/conts/mcp/inner.ts`). `middleware/auth.ts` accepts that token only on
  that call and only for GET/HEAD. Each route then runs with the person's own engine role (set from their
  Property OS Permissions chart), page access, company scope and brand scope. Cost and margin fields are also
  stripped unless the person may see them (`access.ts` `redactMoney`).
- **Changes are confirm first, then do.** Nothing changes until the person says yes in the chat, and every change
  runs through the engine's own route as that person (see "Write actions" below). A connector token still cannot
  write in any other way.
- **Files come back as the file itself, never as a link** (`src/conts/mcp/file-parts.ts`):
  - Files over 10 MiB come in parts (`part` 1..N). PDFs are split by pages into whole PDFs named
    `<stem>-pages-<a>-<b>-of-<N>.pdf`.
  - Other files are split into byte pieces named `<name>.part<k>of<N>`.
  - Files over 100 MiB are refused, and the reply gives the file's name and size.
  - File names contain only letters, digits, `-`, `_` and `.`.

## Who may connect, and how long for

1. The AI app registers itself and sends the person to `/api/mcp/oauth/authorize`. That redirects to Property
   OS at `/dream-crafter-ai-connect?request=...` (`src/pages/DreamCrafterAiConnectPage.tsx`), after sign-in.
2. `POST /api/supply-chain/mcp-consent` checks who may connect:
   - the person is signed in;
   - the person is a desk account (no field or owner accounts: `mayUseScmEngine`);
   - Property OS's AI Connector approval for that person (`hasMcpAccess`): management always passes, anyone
     else needs approval on System > AI Connector.

   It then sends the engine a statement signed with `SCM_ENGINE_SSO_SECRET`. The statement is marked
   `purpose: "mcp-consent"`, names this one request, and carries the person's current Permissions chart levels.
3. The engine verifies the statement. It sets up the person's engine account and role exactly as sign-on does
   (`sso.ts` `prepareAccount`), then issues a one-time code (PKCE S256).
   - The sign-on route `/api/conts-sso` refuses any statement that has a `purpose` or an `aud`.
4. Access tokens last **one hour**. At every refresh, the engine asks Property OS at
   `POST /api/supply-chain/mcp-recheck` whether the person may still connect. The request is a signed statement
   at most a minute old. Property OS answers with a signed statement:
   - **Allowed:** the answer carries the person's current levels. The role is re-synced and the tokens rotate.
   - **Refused** (switched off, moved to a field role, approval withdrawn): every token the person holds is
     revoked.
   - **Property OS cannot be reached:** the refresh answers 503 and nothing changes.

   So a change made in Property OS reaches the connector within the hour, even though Property OS does not
   update the engine's `users` table itself.

Tokens are stored only as SHA-256 hashes. Every tool call is logged in `mcp_calls`. The limit is 60 calls in
any 60 seconds per person, against a runaway loop; there is no daily limit (owner, 25 Dec 2026). Each call claims its place before it runs, in one statement on
`mcp_call_counts` (migration 0477), so calls arriving together cannot pass it; a call the database cannot
count is refused.

## Tools

| Tool | What it does |
| --- | --- |
| `whoami` | The account the connection uses. |
| `search` | The Property OS search box. It runs through the engine's own `GET /api/record-search` (`src/conts/mcp/search-route.ts`), with the person's levels and company and brand scope. |
| `fetch` | One record by an id that `search` returned. |
| `get_document` | One record by its exact number or code. It returns: the key data; a link to the page on Property OS; the list of the record's files (the document's own files, its lines' files, a project's document files, a service case's photos, a product's photos); and the server printout where there is one. |
| `get_file` | One listed file, by its `fileId`. The record is re-opened as the person first, and only a file that is still on its list is served. |
| `list_modules`, `list_endpoints`, `erp_get` | Any readable GET endpoint, optionally with `fields` and `all_pages`. `all_pages` stops at 2,000 rows or 40 pages (The Conts connector: 5,000 rows or 50 pages) and says so when it stopped early. |
| `how_to`, `where_is`, `explain_screen`, `show_me` | Help over the engine's own screens. |
| `get_pdf` | A document's PDF by its number (see Live-test fixes). |
| `list_write_actions`, `propose_change`, `confirm_action`, `cancel_action` and the quick actions | Changes, confirm first (above). |

The engine renders no PDF on the server: quotation, order and invoice PDFs are drawn in the browser with jsPDF, and
the latest one printed for each document is kept (PDF option (c), below). The only server printouts are HTML:

- the service case customer copy, `/api/assr-print/:id?variant=customer`;
- a renovation project's delivery and completion note, `/api/renovation/:id/pod/print`.

`get_document` attaches these as `text/html` files. For every other record it returns the page link and the
files, and says that the PDF is drawn on the page.

## Live-test fixes (13 Dec 2026)

- **Every document opens by its number.** `get_document` and `get_pdf` first take an exact match from the record
  search. A number the search does not settle (`[company prefix-]SO|PO|SI|DO|GRN|PI-YYMM-NNN`, a PO's `_R<n>` too)
  is opened through the document's own route, as the person: a sales or purchase order by the number, the others by
  their list's search. The search only looks at the kinds the person's saved Property OS levels open
  (`search-route.ts`); it now returns `notSearched` with the reason, and a refusal says it (for example "your role has
  no access level for Purchasing in Property OS's Permissions chart") instead of "Nothing numbered".
- **PDFs.** The engine draws document PDFs in the browser (jsPDF) and there is no server generator (ruled out in
  `scm/lib/do-email.ts`). Superseded by PDF option (c) below; the document's stored files still follow the PDF
  (PDFs first, up to 10 MB; the rest listed for `get_file`). A service case's
  printout and a project's delivery and completion note still come back as the file itself.
- **File lists** never give a type as null: a row that stored no type or size (service case attachments, product
  photos, proof-of-delivery photos stored as size 0) is asked of the file's own route (first byte only), and a type
  still unknown comes from the file name.
- **`erp_get` fields** that appear nowhere in the reply are named in the answer, never dropped silently.

## Write actions (13 Dec 2026)

Every POST / PUT / PATCH / DELETE route the engine registers is in one catalog,
`engine/backend/src/conts/mcp/write-conts/catalog.generated.ts`, generated from `app.routes` by
`npm run gen:mcp-write-catalog` (the same list as a CSV: `engine/docs/generated/mcp-write-catalog.csv`). Each entry has
its method and path, module, tier, a one-line summary, the permission its own middleware checks, the body keys its
handler reads, and the GET route that reads the record before and after.

- **Tiers** (`write-conts/rules.ts`, the generic words in `write/classify.ts`):
  - **excluded**, never offered: sign-in, tokens, sessions, webhooks and anything mounted above the staff sign-in
    gate, cron / sync / internal maintenance, the connector itself, private mail, file uploads and imports, and the
    connector's own switches.
  - **high**: deletes, cancels, voids, archives; money (the whole accounting module, refunds, prices, invoices);
    users, roles and access; HR; announcements to all staff; anything that sends outside (emails to suppliers,
    WhatsApp to customers, outside portals, share links).
  - **normal**: everything else.
- **The ratchet** (`tests/mcpWriteCatalog.test.ts`, Engine CI): a write route with no catalog entry fails, and the
  committed catalog must be what the generator builds now.
- **Tools**: `list_write_actions {module?}` (read only); `propose_change {action_id, target, changes}` checks the
  switches, the person's permission, the body and the daily limit, reads the record **as the person**, stores one
  pending proposal for 10 minutes and answers before -> after per field. It writes no business data.
  `confirm_action {confirmationId}` claims the proposal once, re-reads the record and refuses if it changed, then
  makes ONE call through the route itself, in-process, as the person, so the route's own permission and company
  checks run again. High tier (security review round 2): never made from the chat. `confirm_action` only moves the
  proposal to "awaiting approval" for 24 hours; it runs when the person who proposed it clicks Approve on the engine's
  **AI actions** page (`/ai-actions`, their own session; `write-conts/approvals-route.ts`), with the same stale check,
  claimed once. Reject or expiry never runs it. No code, phrase or link reaches the AI app. `cancel_action` drops a
  proposal. A proposal belongs to the person and the token that made it. Values are shown in full (over 4,000
  characters or binary: refused, never cut). There is no daily limit on changes (owner,
  25 Dec 2026; it was 30 normal and 10 high), so `mcp_write_counts` is no longer written.
  Quick actions (`write-conts/wrappers.ts`): `add_service_case_note`, `move_service_case`, `add_project_note`,
  `start_project_stage`, `complete_project_stage`, `set_project_hold`, `clear_project_hold`, `add_project_defect`,
  `close_project_defect`, `start_trade_task`, `complete_trade_task`, `hold_sales_order`, `hold_purchase_order`,
  `hold_delivery_order`, `set_delivery_order_status`. Each is a thin `propose_change` whose catalog entry takes only
  its own fields.
- **The write fence** (`write/permit.ts`, `middleware/auth.ts`): a connector token passes a non-GET only with the
  inner secret AND a single-use, 60-second permit that `confirm_action` grants for exactly that person, method, path
  and body.
- **Switches**, all default off, on the engine's Settings > AI Connector (`settings.manage`):
  `mcp.write.<module>` per module and `mcp.write.high`. A high-tier change needs both.
- **Daily limit**: 30 confirmed changes and 10 high-risk changes per person per 24 hours (`write/limits.ts`, the
  only write limit).
- **Audit**: every confirmed change writes a row in `audit_events` (`services/audit.ts`): the person as actor,
  `action = 'ai_connector.<action id>'`, and `meta` with `via: 'ai_connector'`, the confirmationId, the status,
  `before`, `after` and the fields sent.
- **Help tools**: `how_to`, `where_is`, `explain_screen` and `show_me` over the engine's own screens
  (`help/screens.ts`, checked against `engine/frontend/src/routing/routeManifest.ts`), each naming the AI action that
  does the same where there is one.

**Reuse in the Carres engine.** `src/conts/mcp/write/` imports nothing outside itself. A system supplies a
`WriteAdapter` (`write/types.ts`): its catalog, module labels, quick actions, database handle, where the switches
are stored, the advisory permission check, a read and a write as the person, and its audit writer. The table name
and columns are the same in both engines.

## Database

Migration `migrations-pg/0477_mcp_atomic_rate_counts.sql` adds `public.mcp_call_counts` (the per-call rate limit) and
`public.mcp_register_counts` (the `/register` throttle). Additive, owned by `scm_engine`, row level security on, no
grant. **Apply it before deploying the engine:** the limiter fails closed, so without these tables every connector
call and every app registration is refused.

Migration `migrations-pg/0476_dream_crafter_ai_write_actions.sql` adds `public.mcp_pending_actions` (the proposals;
additive, owned by `scm_engine`, row level security on, no grant). Apply it before deploying the engine.

Migration `migrations-pg/0474_dream_crafter_ai_connector.sql` adds five tables in schema `public`:
`mcp_oauth_clients`, `mcp_auth_requests`, `mcp_oauth_codes`, `mcp_tokens` and `mcp_calls`.

- They are owned by `scm_engine`, with row level security on and no policy or grant.
- The migration is additive. Its reversal is in its header.
- Property OS's connector tables are in schema `pos` and are unaffected.

**Applying it:**

- **Staging:** run `node scripts/migrate-pg.mjs --env-file=<staging env file> --dry-run`, then the same command
  without `--dry-run`.
- **Production:** run Actions → "Apply migrations to production" (`migrate-production.yml`). Do a dry run first,
  then apply with `confirm_ref` = `cweomoenhsjvsxfsmiiw`.
  - Do this **before** the engine deploy. `deploy-engine-production.yml` refuses to publish while production
    has pending migrations.

## Code

| Where | What |
| --- | --- |
| `engine/backend/src/conts/mcp/` | The connector: `routes.ts`, `store.ts`, `documents.ts`, `shape.ts`, `file-parts.ts`, `access.ts`, `propertyOs.ts`, `search-route.ts` and others. It is ported from the Carres engine's `carres/mcp`. |
| `engine/backend/src/conts/sso.ts` | `prepareAccount` and `verifyAssertion`, shared by sign-on and the connector. |
| `functions/api/supply-chain/mcp-consent.ts`, `mcp-recheck.ts` | The Property OS side. |
| `src/pages/DreamCrafterAiConnectPage.tsx` | The Allow screen. |

Tests are in `engine/backend/src/conts/mcp/*.test.ts` (light suite).

## PDF option (c): the latest printed PDF (owner, 13 Dec 2026)

- When the screen prints, saves or previews a document PDF, `pdf-common.ts` `deliverPdf` / `deliverPdfBlob` (the one
  exit every document PDF leaves through) sends that exact PDF in the background to `POST /api/doc-pdfs?number=`
  (`frontend/src/lib/printedPdfArchive.ts`). The print never waits for it; a failed upload is ignored. Only numbered
  documents (SO, PO, SI, DO, GRN, PI, by the number the file name starts with) are kept.
- The engine (`conts/mcp/pdf-copies.ts`, `pdf-copies-route.ts`) keeps it only if the person can open that document
  through its own route now, as ONE latest copy per document (a new print replaces it): bytes in R2 `POD_BUCKET`
  `doc-pdfs/<kind>/<number>/<printed at>.pdf`, the row in `public.mcp_doc_pdf_copies` (migration 0476: kind, number, company,
  the document's `updated_at` when drawn, who printed it, when, size, whether it may show cost).
- `get_pdf` / `get_document` return it as the file (10 MB parts) to a person who may open the document now, in a
  company they hold, and who sees cost when the copy may show it (purchase orders, goods received, purchase invoices
  always count as showing cost); otherwise the reason. If the document changed after the print: "printed on <MYT
  time> by <name>; the document was changed after that, print again for the current version". None yet: said
  plainly, and the document's other stored files are sent. Never a link.
- Storage and the document route sit behind `PdfCopyStore` and `open`, so the Carres engine plugs in its own.
- Server-drawn printouts not covered: the service case print and a project's delivery and completion note are HTML
  printouts made on the server, returned as files already (with the cost check of security item 3).

## Coverage gaps closed (25 Dec 2026)

Carries the two reviewed changes of 16 Dec 2026 onto today's code. A high-tier action is offered only when the approval
page has something to show first, so most of the work is giving each action its "before" (`write-conts/rules.ts`):

- **From a list** (`CONTS_READ_PICKS`): the record is picked from the person's own list. Not found, or found twice:
  nothing is proposed.
- **A new record** (`CONTS_CREATES`): each handler was read, and only adds a record. Every field is shown.
- **Several records** (`CONTS_EACH`, up to 50): each one is read and listed, and all are read again at approval.
- **A whole run** (`CONTS_PREVIEWS`): the route's own dry run is shown, and must give the same answer at approval.
- **A whole set** (`CONTS_REPLACE_ALL`): a field left out is refused by name, since it would be reset.

Counts, of 1,248 write routes: offered 356 -> 517, nothing to show yet 353 -> 109, closed 539 -> 622.

**28 actions that were offered are closed.** The delete scan (`scripts/mcp-delete-scan.ts`) now follows handlers made
by a wrapper, and found 22 that remove rows without the card saying so (renovation quotations, packages, templates,
variation orders, instalment terms and procurement; bank and settlement matching; a sales order refund). The other 6
send something out of the company (four service case links, the purchase order email, new products to the Venture
Portal). The bank screen's "confirm receipt" stays closed too: the card would name the receipt by number only.

## Independent review of 8cbe2dde (14 Dec 2026)

- Tiers are inverted: a write is normal ONLY when it is on the reviewed low-risk list
  (`conts/mcp/write-conts/normal-allow.ts`: notes, comments, defects, checklists, stage and task progress, holds,
  scheduling and crew, site measures, mileage and breakdown logs). Every other route that is not excluded is high, so a
  new route starts high. High words now also include status, credit, release, revert, submit, apply, any `-link`,
  override, cost-anchor and cost-rates; warehouse stock moves, site receipts, stock takes, project finance and cost
  rates, PO instalments and consignment purchase orders are high by prefix. The ratchet in
  `conts/mcp/security.test.ts` lists every normal entry. Counts: 1215 routes, 68 normal, 883 high, 264 excluded.
- Position capabilities and position policy are excluded (a person on the Settings screen only).
- A high entry is offered only when it has a route that reads the record first (for "before" on the approval screen
  and the stale check); a few reads are named by hand (`CONTS_READ_OVERRIDES` in `rules.ts`). 383 high entries are
  offered, 500 are not (the app only).
- Link-making routes (portal sales-link / supplier-link, share links) answer the AI app with status and id only.
- Printed PDF copies: kept only for someone who may edit (and so print) that document; the screen sends the
  `updated_at` it drew from, which becomes the copy's version (refused if newer than the server's; the stale notice
  compares against it); the PDF must carry the document number; a refused or failed upload leaves the previous copy
  (new object first, then the row, then the old object deleted: `doc-pdfs/<kind>/<number>/<printed at>.pdf`); every
  kept copy is in the audit log (`doc_pdf.kept`). The body is capped by the bytes read. The browser no longer says
  whether the copy shows cost; the engine decides that from the document type.
- OAuth: exact hosts only (claude.ai, claude.com, chatgpt.com), no subdomains; loopback unchanged. The app is named by
  the return address the connection was actually authorised through (`mcp_tokens.redirect_uri`, migration 0476).
- A credential-shaped key is refused at any depth of a write's body.

## Re-review of c86e7181 (14 Dec 2026)

- Normal-tier body limits (`NORMAL_BODY_LIMITS` in `normal-allow.ts`, checked before anything is stored): a service
  case note or correction with category "customer" (it shows on the customer's tracking page) and a trade-task change
  carrying `supplierId` are refused; the `add_service_case_note` tool no longer offers "customer". Fleet component
  events (they carry a cost) are high. Counts: 1215 routes, 67 normal, 884 high, 264 excluded.
- PDF copies: the upload check runs the document edit route's own TAGGED permission gates in-process (the covering
  `use` middleware and the route's own: requirePermission, scmAreaGuard and the like); its handler never runs, so any
  check written inside a handler is NOT enforced for uploads; any refusal or error refuses; inflating streams stops at 30 MB in total (decompression bomb); the number must
  appear as a whole token; the screen writes the number into the PDF Subject so CJK-font PDFs pass; a failed row
  write, or a copy that lost to a newer one, deletes its own object, and the winner deletes only objects with an
  earlier key. The row moves only to a strictly later key (time, then the random part), so two uploads in the same
  millisecond never leave the row pointing at a deleted object (check of a76a41b1).
- Residual forged-PDF risk: the content check proves labelling only. The Subject (and all text) is set by the client,
  so someone with edit rights on a document can still upload a hand-made PDF that carries its number. Mitigations:
  edit rights on that document are required, every kept copy is audited with the uploader (`doc_pdf.kept`), and every
  connector answer says who printed the copy and when.
- Mail Center reply: `POST /api/mail-center/threads/:id/reply` takes an optional `strictAfter` (boolean, default
  false). When true, any newer message on the thread (inbound or outbound, anyone's, the caller's own included) or a
  missing / unknown `afterMessageId` returns 409 (`newer_message`, `after_message_required`,
  `after_message_unknown`); `force` does not override it.

## Read hardening (14 Dec 2026)

- **No sign-in-capable link reaches the AI app.** The pending invitations list (`/api/users/invitations`, which
  carried each live `/invite/<token>` sign-up link) cannot be read at all, nor the GET routes that mint a public scan
  token (`.../scan-token`) or a signed photo URL (`.../photos/:key/signed`). In every reply (erp_get, fetch, search,
  all_pages, get_document, get_pdf, get_file metadata, write proposals, write replies and their "before" reads, the
  in-app approval screen) fields named like a link that lets someone in (`invite_url`, `reset_link`, `magic_link`,
  `verify_url`, `accept_url`, `portal_url`, `signed_url`...) are removed, and any text that still holds one (an
  `/invite/<token>`, `/reset/<token>`, `/portal/case/<token>`, `/survey/<token>` path, a sign-in page such as
  `/reset-password` or `/accept-invite`, or a link with `token=`, `sig=` or `X-Amz-Signature=` in its query) becomes
  "(link withheld)" (`access.ts` `redactSecrets` / `withholdSigninLinks`; a last pass over every tool's text in
  `routes.ts` `withholdLinksInText`; server printouts in `documents.ts`). A write reply that carries one is status
  and id only.
- **The per-call rate limit is atomic and never looser than before** (`ratelimit.ts` `CLAIM_CALL_SQL`): one
  conditional upsert on the person's row claims the place before the call runs. The row keeps the times of the last
  60 seconds' calls (the minute rule is an exact sliding 60 seconds). Before, `mcp_calls` was counted and the call was logged after it ran, so parallel calls (or a batch) could
  pass the limit. Each call of a batch claims its own place. Any database error refuses the call.
- **`/register` is atomic** (`store.ts` `REGISTER_SQL`): one statement takes the address's place (10 an hour), then
  the overall place (200 an hour), then inserts the client, each only if the step before succeeded. Counted per clock
  hour in `mcp_register_counts`. Any database error refuses. Idempotent on client_id, so the database layer's retry
  after a timeout answers the client the first run stored. The redirect allow-list and the loopback "unverified"
  consent text are unchanged.
- **Paths are checked where they land.** `classifyPath` refuses any path a Request would rewrite (a "." or ".."
  segment, "//", escapes, characters outside letters, digits and `- . _ ~ / @ + , = :`) and compares the block list
  without case. `src/conts/mcp/fence.ts` runs before every route (public ones too): a call with a connector token from
  the in-process door must land on a path `classifyPath` passes; from outside, only `/api/mcp` and `/.well-known`.
  `middleware/auth.ts` checks the landed path again. The in-process doors (`innerGet`, `innerWrite`, `sameCaller`)
  refuse a path that is not exactly what the Request will carry.
- **Every public link format is withheld** (`access.ts`): `/invite/`, `/reset/`, `/survey/`, `/cpo/`,
  `/portal/case/[<ref>/]<t>`, `/portal/supplier/<t>`, the root links `/d/<t>` (driver scan code), `/c/<t>`, `/b/<t>`
  (calendar shares) and `/track/...`, the public API forms (`/api/public/do-scan|contractor-calendar|brand-calendar|
  beta-client/<t>`, `/api/survey/<t>`, `/api/auth/invite|reset/<t>`), with no minimum token length, also when
  percent-encoded (up to three times, e.g. inside a wa.me `?text=`; a word still encoded after three rounds is
  withheld) or JSON-escaped (`https:\/\/`). Text files are scrubbed whole before they are cut into parts.
- **Text files are found by content and read in their own encoding** (`text-files.ts`, review of #1718): by type or
  name (HTML, text, CSV/TSV, JSON, XML, Markdown, SVG, logs, mail `.eml`/`message/*`, `.ics`, `.vcf`, `.rtf`,
  `.yaml`, `.js`, `.css`) always, even when the bytes start like a PDF or gzip; under a type that says nothing
  (octet-stream, none) and a name that is not a binary format's, unless the bytes carry a real binary signature (ZIP
  and so docx/xlsx, PNG, JPEG, OLE, gzip, PDF, Matroska, TIFF, 7z, RAR, xz, zstd, SQLite; GIF, RIFF, mp4/mov/heic,
  Ogg, FLAC, ID3 and PSD only with non-text bytes after them), read one byte per character if it holds NULs; under any
  other type, when the first 8 KB is text (no NUL and mostly printable, strict UTF-8, or UTF-16 by byte-order mark or
  NUL pattern). UTF-8, UTF-16 and single-byte (Latin-1) text is written back in the same encoding. Mail:
  quoted-printable and base64 parts are decoded (leniently, as RFC 2045 asks), checked and sent decoded (8bit; base64
  written here of exactly the bytes checked when they are not plain text); a part that will not decode, an unknown
  transfer encoding, UTF-7, nesting deeper than 8, two Content-Type or Content-Transfer-Encoding fields, or decoded
  text with a line that would start an enclosing boundary is withheld; encoded header words are checked, and a field
  with one in a charset that does not spell ASCII as ASCII (UTF-7/16/32, UCS-2/4, EBCDIC) is withheld; a binary
  attachment is re-encoded from exactly the bytes checked. Calendars and contact cards are unfolded before they are
  checked, and their quoted-printable or base64 values (also vCard 2.1's bare `QUOTED-PRINTABLE`, `BASE64`, `B`
  parameters, and a quoted `ENCODING="BASE64"`) decoded. A root link after a written-out `\n`/`\N`, `\r` or `\t`
  (calendar text, JSON) starts a line; `\uXXXX`/`\xXX` escapes and HTML character references (`&#47;`, `&#x2F;`,
  `&sol;`, `&colon;`...) are decoded before links are matched. Header names may have spaces before the colon and
  folded values; lone-CR mail is read as CRLF. An mbox of one message is read as mail; one of several is refused.
  Bytes that are not text under a type that says nothing are never rewritten: one that holds a link (also once its
  NULs are taken out, as UTF-32 would show it) is refused (422), and over 2 MB the reply says the file is of no known
  type, not that it is text.
- **Round 3 (review of #1721):** UTF-32 (by its mark too) and any file with NULs anywhere is also checked with the
  NULs taken out; one that shows a link then is refused (422) or its mail part withheld. A word over 8 KB is withheld
  whole only for escapes that spell ASCII (`\u002f`, `&#47;`, `%2F`...), so Python `ensure_ascii` Chinese, RTF and
  `&#25105;` text pass. Mail of more than 1,000 parts is refused (422). Mail is found after a UTF-8 mark or blank
  lines and with headers up to 256 KB, under any name. `<wbr>`, soft hyphens and zero-width characters are taken out
  before matching; `\u{2F}`, CSS `\2f`, octal `\57`, `%u002F`, fullwidth `／`, backslashes or doubled slashes for
  slashes, and text `data:` URIs are decoded. A path-only `/d/`, `/c/`, `/b/` link needs a token of 10 or more
  characters ("Unit /d/12A" is an address). A "+" is a space only in a
  query, so base64 data is not read as links.
- **Round 4 (review of #1721):** a word over 8 KB that holds any ASCII escape is withheld whole, so a long JSON line
  from PHP `json_encode` (which writes `\/` for every `/`) or a long minified script with `\x2f` or `%2F` comes back as
  "(link withheld)" for that word. Write such data with `JSON_UNESCAPED_SLASHES` or line breaks if the AI should read
  it. "Lot /c/ABCDEFGH" passes; a bare site address before a one-letter link (`erp.example.com/d/...`,
  `//host/d/...`) counts as a link with no scheme. `\57a` is read both as octal "/" then "a" and as CSS U+057A; either reading showing a link
  withholds it. More invisible characters are taken out before matching (byte-order mark, LRM / RLM, U+180E,
  U+2061-U+2064, U+034F, `&zwnj;`, `&zwj;`, `&ZeroWidthSpace;`, `&NoBreak;`). Mail is also found after lines of
  only spaces or tabs and in UTF-16 with its mark; mail with no blank line in its first 256 KB is withheld.
- **Follow-up to #1721:** a one-letter link (`/d/`, `/c/`, `/b/`) without `http(s)://host` needs a token of 10 or
  more letters, digits, `_` or `-`. A bare site address counts in any case (`Erp.example.my`, as phones write it), with
  any top-level domain in any case, `_` in a label, by IP, `localhost:port`, `[::1]`, a trailing dot or punycode
  (`window.innerWidth/d/2` passes on the token rule), and `/\d/.test(...)` is not a link. Every
  default-ignorable character (variation selectors, tag characters, Hangul fillers, bidi controls...), U+FFF9-FFFB,
  `&shy` without `;` and any numeric reference to one is taken out before matching. When a link is withheld only the
  word that hides it changes: other text, emoji joiners and direction marks come back byte for byte. The 256 KB
  header rule applies to text that starts with a mail header (`From:`, `Received:`, `MIME-Version:`, `Content-Type:`,
  `Date:`, any `X-`...), holds `MIME-Version:`, `Content-Type:` or `Content-Transfer-Encoding:` in those 256 KB, or
  declares a base64 or quoted-printable body there, to any file declared as mail (type or `.eml`), and to text with a
  `MIME-Version:` or base64 / quoted-printable `Content-Transfer-Encoding:` line anywhere; another `Key: value` log is read
  as text. A line of only spaces or tabs ends mail headers everywhere.
- **A text file over 2 MB is not sent** (`TEXT_SCRUB_MAX_BYTES`): it is too large to check for links within a Worker's
  memory, so the reply says so and to open it in Dream Crafter ERP. It is never sent unchecked. Each check is one pass
  over the bytes; `tests/mcpTextFiles.test.ts` runs every adversarial shape at 2 MB under a 48 MB heap and in linear
  time, and fuzzes mail, cards and encodings.
- **A delivery order's PDF is not sent** (`pdf-copies.ts` `SCAN_CODE_PDF_KINDS`): its print carries the driver's
  no-login scan code (`/d/<token>`, which can advance the delivery). The reply says so and to open it in the app. Of
  the kept printed documents (SO, PO, SI, DO, GRN, PI) only the delivery order's print draws such a code.
- Tests: `src/conts/mcp/readhardening.test.ts`, `tests/mcpRateLimit.test.ts`, `tests/mcpOauthRoutes.test.ts`, and
  the real-Postgres race `tests-pg/mcpAtomicLimits.pg.test.ts` (30 parallel calls or registrations one below a
  limit: exactly one passes; the sliding minute; no daily limit; a retried registration). The engine
  CI runs it against a postgres:16 service.

## Reporting a wrong number (`report_wrong_answer`)

Same tool and rules as Property OS (`docs/AI-CONNECTOR.md`), with its own table and call-log fields (migration 0537). The
engine Worker needs its own `IT_HUB_URL` and `IT_HUB_API_KEY`, both as secrets (the production settings file may name only Conts's own things); until IT sets both, the tool says so and records the
attempt. Apply 0537 before publishing the engine: its call log writes the new fields without checking for them (the
engine deploy already stops while a migration is pending).
