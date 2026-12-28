import { Hono, type Context } from "hono";
import type { Env } from "../types";
import { requirePageAccess } from "../middleware/auth";
import { activeCompanySql } from "../scm/lib/companyScope";
import type { Db } from "../services/renovation/load";
import { readProjectDocuments } from "../services/renovation/documents";
import { readStatusLines } from "../services/renovation/procurementStatus";
import { docFlowColumnsReady } from "../scm/routes/renovation-doc-flow";

type Ctx = Context<{ Bindings: Env }>;
const app = new Hono<{ Bindings: Env }>();
const db = (c: Ctx) => c.env.DB as unknown as Db;

app.get("/:id/documents", requirePageAccess("projects.list"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "invalid_id" }, 400);
  try {
    const p = await db(c).prepare(`SELECT company_id::int AS company_id FROM projects WHERE id = ? AND project_kind = 'renovation'${activeCompanySql(c)}`)
      .bind(id).first<{ company_id: number }>();
    if (!p) return c.json({ error: "not_found" }, 404);
    if (!(await docFlowColumnsReady(db(c)))) return c.json({ ready: false, projectId: id });
    return c.json({ ready: true, projectId: id, ...(await readProjectDocuments(db(c), id, Number(p.company_id))) });
  } catch (e) {
    console.error("[renovation] documents read failed", e);
    return c.json({ error: "renovation_read_failed", message: "The project's documents could not be read. Try again." }, 409);
  }
});

app.get("/:id/procurement-status", requirePageAccess("projects.list"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "invalid_id" }, 400);
  try {
    const p = await db(c).prepare(`SELECT company_id::int AS company_id FROM projects WHERE id = ? AND project_kind = 'renovation'${activeCompanySql(c)}`)
      .bind(id).first<{ company_id: number }>();
    if (!p) return c.json({ error: "not_found" }, 404);
    const so = await db(c).prepare(`SELECT count(*)::int AS n FROM scm.mfg_sales_orders WHERE project_id = ? AND company_id = ? AND status::text <> 'CANCELLED'`)
      .bind(id, Number(p.company_id)).first<{ n: number }>();
    const soCount = Number(so?.n ?? 0);
    if (!(await docFlowColumnsReady(db(c)))) return c.json({ ready: false, projectId: id, soCount, lines: [] });
    return c.json({ ready: true, projectId: id, soCount, lines: await readStatusLines(db(c), id, Number(p.company_id)) });
  } catch (e) {
    console.error("[renovation] procurement status read failed", e);
    return c.json({ error: "renovation_read_failed", message: "Where the goods stand could not be read. Try again." }, 409);
  }
});

export default app;
