/* What the project board reads per project: each long list is sorted into projects once (21 Dec 2026). */
import { describe, expect, it } from "vitest";
import { loadRenovationFacts, type Db, type ProjectRow } from "../src/services/renovation/load";

type Row = Record<string, unknown>;
type Tables = Partial<Record<"sos" | "taskLines" | "stages" | "checklist" | "tasks" | "lines", Row[]>>;

const project = (id: number) => ({ id, company_id: 1, project_type_id: null }) as unknown as ProjectRow;
const contract = (doc_no: string, project_id: number, so_date: string) => ({ doc_no, project_id, so_date, status: "RENO_CONFIRMED", local_total_sen: 100, so_kind: "RENOVATION" });
const line = (so_item_id: string, doc_no: string, over: Row = {}) => ({
  so_item_id, doc_no, stage_code: null, supply_by_owner: false, supplier_id: null, unit_cost_sen: 0, room: "", omitted_by_vo_id: null,
  qty: 1, item_code: "SKU", description: "Line", category: "SOFA", category_group: "FURNITURE", sub_category: null, ...over,
});

/** Answers the board's reads from `t`; the tables a test leaves out read as missing. */
function dbOf(t: Tables): Db {
  const answer = (sql: string): Row[] => {
    if (/AS task_lines/.test(sql)) return [{ types: [], sos: t.sos ?? [], task_lines: t.taskLines ?? [], flow_steps: [], key_holders: [], assignees: [] }];
    if (/FROM project_stages/.test(sql)) return t.stages ?? [];
    if (/FROM project_checklist/.test(sql)) return t.checklist ?? [];
    if (/FROM project_trade_tasks t/.test(sql)) return t.tasks ?? [];
    if (/FROM scm\.reno_doc_lines/.test(sql)) return t.lines ?? [];
    if (/FROM (project_handovers|project_defects|scm\.purchase_order_items|scm\.delivery_order_items|scm\.grn_items)/.test(sql)) return [];
    throw new Error('relation "not_here" does not exist');
  };
  return {
    prepare: (sql) => {
      const stmt = {
        bind: () => stmt,
        all: async <T>() => ({ results: answer(sql) as T[] }),
        first: async <T>() => (answer(sql)[0] ?? null) as T | null,
        run: async () => ({}),
      };
      return stmt;
    },
  };
}

describe("loadRenovationFacts", () => {
  it("gives each project its own rows, in the order they were read", async () => {
    const facts = await loadRenovationFacts(dbOf({
      sos: [contract("SO-1B", 1, "2026-11-20"), contract("SO-2", 2, "2026-11-01"), contract("SO-1A", 1, "2026-11-05"), { ...contract("SO-3", 3, "2026-11-01"), so_kind: "STANDARD" }],
      lines: [line("b1", "SO-1B"), line("c1", "SO-2"), line("a1", "SO-1A"), line("a2", "SO-1A", { omitted_by_vo_id: "vo-1" })],
      tasks: [{ id: 11, project_id: 1 }, { id: 12, project_id: 1 }, { id: 21, project_id: 2 }],
      taskLines: [{ task_id: 21, so_item_id: "c1" }, { task_id: 12, so_item_id: "a1" }, { task_id: 99, so_item_id: "c1" }, { task_id: 11, so_item_id: "b1" }],
      stages: [{ project_id: 2, stage_key: "design" }, { project_id: 1, stage_key: "design" }, { project_id: 1, stage_key: "hardware" }],
      checklist: [{ id: 5, project_id: 2 }, { id: 6, project_id: 1 }],
    }), [project(1), project(2), project(3)], { stage: false });

    const one = facts.get(1)!;
    expect(one.so?.doc_no).toBe("SO-1A");
    expect(one.allLines?.map((l) => l.soItemId)).toEqual(["b1", "a1", "a2"]);
    expect(one.lines?.map((l) => l.soItemId)).toEqual(["b1", "a1"]);
    expect(one.tasks.map((t) => t.id)).toEqual([11, 12]);
    expect(one.taskLines.map((l) => l.task_id)).toEqual([12, 11]);
    expect(one.stored.map((s) => s.stage_key)).toEqual(["design", "hardware"]);
    expect(one.checklist.map((c) => c.id)).toEqual([6]);

    const two = facts.get(2)!;
    expect(two.lines?.map((l) => l.soItemId)).toEqual(["c1"]);
    expect(two.taskLines.map((l) => l.task_id)).toEqual([21]);

    /* An ordinary order drives no stage, and a project with nothing of its own reads as empty. */
    expect(facts.get(3)).toMatchObject({ so: null, lines: null, linesUnavailable: "no_so", tasks: [], taskLines: [], stored: [], checklist: [] });
  });

  it("reads a contract line's own columns", async () => {
    const facts = await loadRenovationFacts(dbOf({
      sos: [contract("SO-1", 1, "2026-11-01")],
      lines: [line("a1", "SO-1", { stage_code: "hardware", supply_by_owner: true, supplier_id: "s1", unit_cost_sen: 500, room: "Kitchen", sub_category: "hood" })],
    }), [project(1)], { stage: false });
    expect(facts.get(1)!.lines).toEqual([{
      soItemId: "a1", soDocNo: "SO-1", category: "SOFA", group: "FURNITURE", subCategory: "HOOD", stageOverride: "hardware", supplyByOwner: true, needsPod: false,
      qty: 1, room: "Kitchen", description: "Line", itemCode: "SKU", omitted: false, supplierId: "s1",
    }]);
  });

  it("looks at each site task a fixed number of times, however many projects there are", async () => {
    let looks = 0;
    const PROJECTS = 40, EACH = 5;
    const tasks = Array.from({ length: PROJECTS * EACH }, (_, i) => ({
      get id() { looks++; return i + 1; },
      get project_id() { looks++; return (i % PROJECTS) + 1; },
    }));
    const facts = await loadRenovationFacts(dbOf({
      tasks, taskLines: tasks.map((_, i) => ({ task_id: i + 1, so_item_id: `item-${i}` })),
    }), Array.from({ length: PROJECTS }, (_, i) => project(i + 1)), { stage: false });
    expect(facts.get(PROJECTS)!.taskLines).toHaveLength(EACH);
    expect(looks).toBeLessThan(tasks.length * 6);
  });
});
