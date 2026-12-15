// Generates the AI Connector WRITE catalog from the engine's own route registrations (owner, 13 Dec 2026: every write
// route listed once, tiered, the single source of truth for what the connector may propose).
//
//   npx tsx scripts/gen-mcp-write-catalog.ts           write src/conts/mcp/write-conts/catalog.generated.ts and
//                                                       ../docs/generated/mcp-write-catalog.csv, print the counts
//   npx tsx scripts/gen-mcp-write-catalog.ts --check   fail when either file is out of date
//
// What it reads, all from the assembled app (src/index.ts `app.routes`), so it cannot drift from what is served:
//   - every POST / PUT / PATCH / DELETE route, and whether it is mounted above the staff sign-in gate;
//   - the permission each route's middleware checks (lib/gate-tags.ts records it as the middleware is built);
//   - the body keys its handler reads (from the handler's own source text: `body.x`, `const { x } = await c.req.json()`);
//   - the GET route that reads the same record (same static segments, parameters in the same places).
// The tier comes from src/conts/mcp/write-conts/rules.ts (reviewed by module) through src/conts/mcp/write/classify.ts.
// Never a delete: every HTTP DELETE and delete-word route is excluded, and so is every route whose handler deletes rows
// (scripts/mcp-delete-scan.ts) unless src/conts/mcp/write-conts/delete-overrides.ts allows each place with a reason.
// The ratchet test (src/conts/mcp/write-conts/catalog.test.ts) re-reads app.routes at test time.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "../src/index";
import { auth } from "../src/middleware/auth";
import { buildCatalog, catalogCsv, countsMarkdown, renderCatalogTs } from "../src/conts/mcp/write-conts/generate";
import { scanDeletes } from "./mcp-delete-scan";

const here = path.dirname(fileURLToPath(import.meta.url));
const tsOut = path.resolve(here, "../src/conts/mcp/write-conts/catalog.generated.ts");
const csvOut = path.resolve(here, "../../docs/generated/mcp-write-catalog.csv");

// No delete, ever (owner rule, 15 Dec 2026): every route whose handler, or a helper it calls, deletes rows.
const catalog = buildCatalog(app.routes, auth, scanDeletes(app.routes));
const ts = renderCatalogTs(catalog);
const csv = catalogCsv(catalog);

if (process.argv.includes("--check")) {
  const same = (f: string, want: string) => fs.existsSync(f) && fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n") === want;
  const bad = [[tsOut, ts], [csvOut, csv]].filter(([f, w]) => !same(f, w)).map(([f]) => path.relative(process.cwd(), f));
  if (bad.length) {
    console.error(`Out of date: ${bad.join(", ")}. Run: npx tsx scripts/gen-mcp-write-catalog.ts`);
    process.exit(1);
  }
  console.log(`mcp write catalog up to date (${catalog.length} routes)`);
} else {
  fs.mkdirSync(path.dirname(csvOut), { recursive: true });
  fs.writeFileSync(tsOut, ts);
  fs.writeFileSync(csvOut, csv);
  console.log(countsMarkdown(catalog));
}
