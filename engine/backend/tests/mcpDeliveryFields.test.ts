// Drill, 25 Dec 2026: the schedule and crew actions were offered to the AI with no fields, no current date and only ids
// to show. Their fields are declared (rules.ts CONTS_BODY_FIELDS), the card names the people, and the schedule has a
// read of its own. Synthetic data only (ZZTEST*).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { describe, expect, test } from "vitest";
import { beforeFingerprint, comparedKeys, fieldChanges, namedChanges } from "../src/conts/mcp/write/diff";
import { WRITE_CATALOG } from "../src/conts/mcp/write-conts/catalog.generated";
import { resolveCrewSeats } from "../src/scm/lib/crew-seats";
import { scheduleReadHandler } from "../src/scm/routes/delivery-schedule-read";

type Row = Record<string, any>;
const entry = (id: string) => WRITE_CATALOG.find((e) => e.id === id)!;
const crew = entry("scm_delivery_orders_mfg_id_crew_put");
const schedule = entry("scm_delivery_planning_type_id_schedule_patch");
const read = (rows: Record<string, Row>) => async (path: string) =>
  path in rows ? { ok: true as const, status: 200, value: rows[path] } : { ok: false as const, status: path.includes("/trips/") ? 404 : 403, message: "no" };
const LISTS = {
  "/api/scm/drivers": { drivers: [{ id: "zz-d1", name: "ZZTEST Ali", driver_code: "DRV-01" }] },
  "/api/scm/lorries": { lorries: [{ id: "zz-l1", plate: "ZZT 1234" }] },
};

describe("the fields offered are the ones the handlers read", () => {
  test("schedule: every key of scheduleSchema, and only those", () => {
    const src = readFileSync(resolve(__dirname, "../src/scm/routes/delivery-planning.ts"), "utf8");
    const schema = src.slice(src.indexOf("const scheduleSchema = z.object({"), src.indexOf("\n});", src.indexOf("const scheduleSchema")));
    const keys = [...schema.matchAll(/^ {2}([A-Za-z0-9]+): z\./gm)].map((m) => m[1]).sort();
    expect(keys.length).toBeGreaterThan(10);
    expect(schedule.body).toEqual({ keys, strict: true });
    expect(schedule.read).toBe("/api/scm/delivery-planning/:type/:id/schedule");
    expect(schedule.tier).toBe("normal"); // unchanged
  });
  test("crew: the five seats", () => {
    expect(crew.body).toEqual({ keys: Object.keys(resolveCrewSeats({}, {})).sort(), strict: true });
    expect(crew.tier).toBe("normal"); // unchanged
  });
});

describe("the card names people and lorries", () => {
  const before = { deliveryOrder: { status: "DRAFT" }, crew: { driver_1_id: "zz-d0", driver_1_name: "ZZTEST Bala", lorry_id: null, lorry_plate: null } };
  const card = (body: Row, rows: Record<string, Row> = LISTS) => namedChanges(crew, before, body, fieldChanges("update", before, body), read(rows));
  test("before and after are names", async () => {
    expect(await card({ driver1Id: "zz-d1", lorryId: "zz-l1" })).toEqual({ ok: true, changes: [
      { field: "driver1Id", before: "ZZTEST Bala", after: "ZZTEST Ali DRV-01" },
      { field: "lorryId", before: "(none)", after: "ZZT 1234" },
    ] });
    expect(await card({ driver1Id: null })).toEqual({ ok: true, changes: [{ field: "driver1Id", before: "ZZTEST Bala", after: "(none)" }] });
  });
  test("an id that is not on the list is refused: the route would save a blank name", async () => {
    const r = await card({ driver1Id: "zz-wrong" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/No driver in use has the id zz-wrong.*nothing was proposed/);
  });
  test("a list the person may not open: the id, and it says the name could not be read", async () => {
    const r = await card({ driver1Id: "zz-d1" }, {});
    expect(r.ok && r.changes[0].after).toBe("zz-d1 (its name could not be read)");
  });
  test("a crew changed by someone else meanwhile makes the proposal stale", async () => {
    const body = { driver1Id: "zz-d1" };
    const now = { ...before, crew: { ...before.crew, driver_1_id: "zz-d9" } };
    const print = (r: Row) => beforeFingerprint(r, comparedKeys(crew, body));
    expect(await print(before)).toBe(await print(structuredClone(before)));
    expect(await print(now)).not.toBe(await print(before));
  });
});

/** Rows by table; eq, in, neq filter; anything else is accepted. */
function fakeSb(tables: Record<string, Row[]>) {
  return { from: (t: string) => {
    let rows = [...(tables[t] ?? [])];
    const q: any = {
      select: () => q, order: () => q, limit: () => q, or: () => q,
      eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
      neq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] !== v)), q),
      in: (k: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[k]))), q),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok),
    };
    return q;
  } };
}

describe("GET /delivery-planning/:type/:id/schedule", () => {
  const tables = {
    mfg_sales_orders: [{ doc_no: "ZZTEST-SO1", company_id: 1, customer_delivery_date: "2026-12-20", amended_delivery_date: "2026-12-22", delivery_state: "PENDING_DELIVERY", status: "CONFIRMED" }, { doc_no: "ZZTEST-SO2", company_id: 2, status: "CONFIRMED" }],
    delivery_orders: [{ id: "zz-do1", so_doc_no: "ZZTEST-SO1", company_id: 1, do_number: "ZZTEST-DO1", status: "DRAFT" }],
    trip_stops: [{ do_id: "zz-do1", trip_id: "zz-t1", created_at: "2026-12-01" }],
    trips: [{ id: "zz-t1", company_id: 1, trip_no: "TRIP-ZZ1", trip_date: "2026-12-22", status: "PLANNED", lorry_id: "zz-l1", driver_id: "zz-d1", helper_1_id: null, helper_2_id: null, warehouse_id: null }],
    lorries: [{ id: "zz-l1", plate: "ZZT 1234" }],
    drivers: [{ id: "zz-d1", name: "ZZTEST Ali" }],
  };
  const app = new Hono<any>();
  app.use("*", async (c, next) => { c.set("supabase", fakeSb(tables)); c.set("companyId", 1); c.set("allowedCompanyIds", [1]); await next(); });
  app.get("/:type/:id/schedule", scheduleReadHandler);
  const get = async (p: string) => { const r = await app.request(p); return { status: r.status, body: (await r.json()) as Row }; };
  test("a sales order: its date, trip, lorry and driver, under the names the PATCH takes", async () => {
    const r = await get("/so/ZZTEST-SO1/schedule");
    expect(r.body).toMatchObject({ scheduleDate: "2026-12-22", customerDeliveryDate: "2026-12-20", tripId: "zz-t1", tripNo: "TRIP-ZZ1", lorryPlate: "ZZT 1234", driverName: "ZZTEST Ali", helper1Id: null });
  });
  test("a delivery order: the date of the trip it is on", async () => {
    expect((await get("/do/zz-do1/schedule")).body).toMatchObject({ number: "ZZTEST-DO1", scheduleDate: "2026-12-22", driverId: "zz-d1" });
  });
  test("another company's order, or an unknown one, is not found; a wrong type is refused", async () => {
    expect((await get("/so/ZZTEST-SO2/schedule")).status).toBe(404);
    expect((await get("/so/ZZTEST-NONE/schedule")).status).toBe(404);
    expect((await get("/zz/1/schedule")).status).toBe(400);
  });
});
