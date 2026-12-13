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
- **It is read only.** Nothing can be created, changed or deleted.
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
   - The sign-on route `/api/conts-sso` refuses any statement that has a `purpose`.
4. Access tokens last **one hour**. At every refresh, the engine asks Property OS at
   `POST /api/supply-chain/mcp-recheck` whether the person may still connect. The request is a signed statement
   at most a minute old. Property OS answers with a signed statement:
   - **Allowed:** the answer carries the person's current levels. The role is re-synced and the tokens rotate.
   - **Refused** (switched off, moved to a field role, approval withdrawn): every token the person holds is
     revoked.
   - **Property OS cannot be reached:** the refresh answers 503 and nothing changes.

   So a change made in Property OS reaches the connector within the hour, even though Property OS does not
   update the engine's `users` table itself.

Tokens are stored only as SHA-256 hashes. Every tool call is logged in `mcp_calls`. Limits are 60 calls a
minute and 3,000 a day per person.

## Tools

| Tool | What it does |
| --- | --- |
| `whoami` | The account the connection uses. |
| `search` | The Property OS search box. It runs through the engine's own `GET /api/record-search` (`src/conts/mcp/search-route.ts`), with the person's levels and company and brand scope. |
| `fetch` | One record by an id that `search` returned. |
| `get_document` | One record by its exact number or code. It returns: the key data; a link to the page on Property OS; the list of the record's files (the document's own files, its lines' files, a project's document files, a service case's photos, a product's photos); and the server printout where there is one. |
| `get_file` | One listed file, by its `fileId`. The record is re-opened as the person first, and only a file that is still on its list is served. |
| `list_modules`, `list_endpoints`, `erp_get` | Any readable GET endpoint, optionally with `fields` and `all_pages`. |

**There is no `get_pdf` tool.** The engine renders no PDF on the server: quotation, order and invoice PDFs are
drawn in the browser with jsPDF. The only server printouts are HTML:

- the service case customer copy, `/api/assr-print/:id?variant=customer`;
- a renovation project's delivery and completion note, `/api/renovation/:id/pod/print`.

`get_document` attaches these as `text/html` files. For every other record it returns the page link and the
files, and says that the PDF is drawn on the page.

## Database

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
