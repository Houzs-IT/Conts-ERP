import { describe, expect, it } from "vitest";
import type { BetaBoard, BetaBoardProject } from "./renovationBetaBoardApi";
import {
  add, amendDue, amendmentNeedsApproval, bookIssue, pausedDaysLeft, buildModel, conditionText, deadlineGroups, designSteps, diff, ds, filterCounts, homeCounts, inFilter, homeList, homeRow, initials, items,
  listFor, monthCells, whoName, nextFor, progressByPerson, progressList, rangeFor, reportsOf, secondPaymentText, shiftMonth, stage, status, stepDone, type BoardModel, type DesignProject,
} from "./renovationBetaBoard";

const TODAY = "2026-10-23";
const JX = { id: 1, name: "Jia Xin" };
const YT = { id: 2, name: "Ying Tzy" };
const YX = { id: 3, name: "Yi Xuan" };
const AL = { id: 4, name: "Alex" };

let nextId = 100;
const id = (): number => nextId++;

function project(over: Partial<BetaBoardProject> & { id: number; building: string; unitNo: string; customerName: string }): BetaBoardProject {
  return {
    code: null, name: `${over.building} ${over.unitNo}`, salesName: null, createdOn: null, handoverOn: null,
    lead: JX, person3d: null, person2d: null, sitePic: AL, measuredOn: "2026-09-01",
    start3dOn: null, start2dOn: null, poDoneOn: null, files: [], notes: [], reviews: [], appointments: [], payment: { state: "ok", label: "1st payment" },
    ...over,
  };
}

const file = (kind: "3d" | "2d", version: number, submittedOn: string): { id: number; kind: "3d" | "2d"; version: number; submittedOn: string } => ({
  id: id(), kind, version, submittedOn,
});

function approved(f: { id: number }, on: string): { fileId: number; sentOn: string | null; approvedOn: string | null } {
  return { fileId: f.id, sentOn: null, approvedOn: on };
}

function board(projects: BetaBoardProject[]): BetaBoard {
  return {
    today: TODAY, mePersonId: 1, settings: { design3dDays: 10, design2dDays: 12, amendmentDays: 3 },
    people: [JX, YT, YX, AL].map((p) => ({ ...p, roles: [] })), projects, events: [],
  };
}

/* Rows rebuilt from the mockup's sample projects. */
/* The server closes only 2D notes, so the 3D rounds here are answered by later versions, never by closedOn. */
const f4 = file("3d", 1, "2026-10-08");
const f4b = file("3d", 2, "2026-10-16");
const baron = project({
  id: 4, building: "Baron", unitNo: "C-20-08", customerName: "Mr Albert", start3dOn: "2026-09-28", files: [f4, f4b], reviews: [approved(f4, "2026-10-09")],
  notes: [
    { id: 41, kind: "3d", notedOn: "2026-10-13", closedOn: null, days: null },
    { id: 42, kind: "3d", notedOn: "2026-10-20", closedOn: null, days: null },
  ],
});
const f5a = file("3d", 1, "2026-09-24");
const f5b = file("2d", 1, "2026-10-09");
const trinity = project({
  id: 5, building: "Trinity Wellnessa", unitNo: "A2-15-03A", customerName: "Mr Teoh", lead: YT, start3dOn: "2026-09-14", start2dOn: "2026-09-28",
  files: [f5a, f5b], reviews: [approved(f5a, "2026-09-26"), approved(f5b, "2026-10-12")], poDoneOn: "2026-10-12", handoverOn: "2026-11-27",
  appointments: [{ kind: "carpentry_measure", onDate: "2026-10-24", atTime: "10:00:00", personId: 2, withText: "Ah Seng (carpenter)", doneAt: null }],
});
const f11a = file("3d", 1, "2026-08-20");
const f11b = file("2d", 1, "2026-09-05");
const lakeville = project({
  id: 11, building: "Lakeville", unitNo: "C-15-07", customerName: "Ms Wong", start3dOn: "2026-08-10", start2dOn: "2026-08-24",
  files: [f11a, f11b], reviews: [approved(f11a, "2026-08-22"), approved(f11b, "2026-09-07")], poDoneOn: "2026-09-15", handoverOn: "2026-11-20",
  appointments: [
    { kind: "carpentry_measure", onDate: "2026-10-14", atTime: "10:00:00", personId: 1, withText: "Ah Seng (carpenter)", doneAt: "2026-10-14T03:00:00Z" },
    { kind: "site_briefing", onDate: "2026-10-26", atTime: "10:30:00", personId: 1, withText: "Alex", doneAt: null },
  ],
});
const fresh = project({ id: 13, building: "Bukit Jalil The Park 2", unitNo: "", customerName: "Ms Tan", lead: null, sitePic: null, measuredOn: null });
const f6 = file("3d", 1, "2026-10-20");
const aster = project({ id: 6, building: "Aster Hill", unitNo: "B-01-06", customerName: "Mr Aiden", lead: YT, start3dOn: "2026-10-10", files: [f6] });
const f1a = file("3d", 1, "2026-10-08");
const legacy = project({
  id: 1, building: "Legacy OUG", unitNo: "A26-03", customerName: "Mr Wayne", start3dOn: "2026-09-28", start2dOn: "2026-10-12", person2d: YX,
  files: [f1a], reviews: [approved(f1a, "2026-10-10")],
});
const f10 = file("3d", 1, "2026-09-03");
const riana = project({ id: 10, building: "Seri Riana", unitNo: "C-12-03", customerName: "Ms Lim", start3dOn: "2026-08-24", files: [f10], reviews: [approved(f10, "2026-09-05")] });

const m: BoardModel = buildModel(board([baron, trinity, lakeville, fresh, aster, legacy, riana]));
const get = (pid: number): DesignProject => {
  const p = m.byId.get(pid);
  if (!p) throw new Error(`no project ${pid}`);
  return p;
};


// These are Dream Crafter screens: dates read day first (YH, 11 Nov 2026).

describe("dates", () => {
  it("adds and counts days without a time zone", () => {
    expect(add("2026-10-30", 3)).toBe("2026-11-02");
    expect(diff("2026-10-24", TODAY)).toBe(1);
    expect(ds("2026-10-23")).toBe("23/10");
  });
  it("makes badge letters", () => {
    expect(initials("Jia Xin")).toBe("JX");
    expect(initials("Alex")).toBe("AL");
  });
});

describe("status words", () => {
  it("follows the mockup for each condition", () => {
    expect(conditionText(m, get(4))).toBe("B - 3D amendment");
    // After 2D the first open work of Design work comes next (owner, 19 Nov 2026; Second payment is no longer a work).
    expect(conditionText(m, get(5))).toBe("D - Carpentry measure booked");
    expect(conditionText(m, get(11))).toBe("D - Site briefing booked");
    expect(conditionText(m, get(13))).toBe("A - New · team not assigned");
    expect(conditionText(m, get(6))).toBe("B - 3D sent · waiting client");
    expect(conditionText(m, get(1))).toBe("C - 2D in progress");
  });
  it("says Done all design when every step is done", () => {
    const done = buildModel(board([{
      ...lakeville, appointments: lakeville.appointments.map((a) => ({ ...a, doneAt: "2026-10-26T01:00:00Z" })),
      payment: { state: "ok" as const, label: "2 of 4 paid", outstandingSen: 0, paid: 2 }, variants: { lines: 3, missing: 0 },
    }]));
    expect(status(done, done.projects[0])[0]).toBe("E");
    const variantsOpen = buildModel(board([{ ...lakeville, appointments: lakeville.appointments.map((a) => ({ ...a, doneAt: "2026-10-26T01:00:00Z" })),
      payment: { state: "ok" as const, label: "2 of 4 paid", outstandingSen: 0, paid: 2 }, variants: { lines: 3, missing: 1 } }]));
    expect(status(variantsOpen, variantsOpen.projects[0])[1]).toBe("Pending variants");
  });
  it("lists every project with lines missing a variant under Variants, whatever step it is on", () => {
    const early = buildModel(board([{ ...lakeville, variants: { lines: 4, missing: 2, pending: [{ itemCode: "SOF-HLM-6112", missing: ["colour"] }] } }]));
    const p = early.projects[0];
    expect(inFilter(early, p, "step:variants")).toBe(true);
    expect(filterCounts(early, early.projects).steps.variants).toBe(1);
    expect(p.variants.pending[0].itemCode).toBe("SOF-HLM-6112");
    const picked = buildModel(board([{ ...lakeville, variants: { lines: 4, missing: 0 } }]));
    expect(inFilter(picked, picked.projects[0], "step:variants")).toBe(false);
    expect(picked.projects[0].variants.pending).toEqual([]);
  });
  it("re-opens the stage when an amendment is open after approval", () => {
    expect(stage(m, get(4), "3").st).toBe("work");
    expect(m.byId.get(4)?.design["3"].am.map((a) => a.done)).toEqual(["2026-10-16", null]);
  });
  it("answers a 3D amendment with the next version, then needs that version approved", () => {
    const v1 = file("3d", 1, "2026-10-08");
    const v2 = file("3d", 2, "2026-10-16");
    const note = { id: 91, kind: "3d" as const, notedOn: "2026-10-13", closedOn: null, days: null };
    const sent = buildModel(board([project({ id: 9, building: "Aster", unitNo: "A1", customerName: "X", start3dOn: "2026-09-28", files: [v1, v2], notes: [note], reviews: [approved(v1, "2026-10-10")] })]));
    expect(stage(sent, sent.projects[0], "3").st).toBe("wait");
    expect(status(sent, sent.projects[0])[1]).toBe("3D sent · waiting client");
    const ok = buildModel(board([project({ id: 9, building: "Aster", unitNo: "A1", customerName: "X", start3dOn: "2026-09-28", files: [v1, v2], notes: [note], reviews: [approved(v1, "2026-10-10"), approved(v2, "2026-10-18")] })]));
    expect(stage(ok, ok.projects[0], "3").st).toBe("ok");
    const open = buildModel(board([project({ id: 9, building: "Aster", unitNo: "A1", customerName: "X", start3dOn: "2026-09-28", files: [v1], notes: [note], reviews: [approved(v1, "2026-10-10")] })]));
    expect(stage(open, open.projects[0], "3").st).toBe("work");
  });
  it("counts the first 3D file as the stage start when no start date is saved", () => {
    const g = buildModel(board([{ ...aster, start3dOn: null, measuredOn: "2026-10-05" }]));
    expect(g.projects[0].design["3"].s).toBe("2026-10-05");
    expect(g.projects[0].design["3"].done).toBe("2026-10-20");
  });
});

describe("Measure step", () => {
  it("is done once the 3D has started, as the condition pill reads it", () => {
    const started = buildModel(board([{ ...aster, measuredOn: null, appointments: [] }]));
    expect(stepDone(started, started.projects[0], "measure")).toBe(true);
    const none = buildModel(board([{ ...aster, measuredOn: null, appointments: [], start3dOn: null, files: [] }]));
    expect(stepDone(none, none.projects[0], "measure")).toBe(false);
  });
});

describe("next step and Home", () => {
  it("finds the next deadline", () => {
    expect(nextFor(m, get(4))).toMatchObject({ t: "3D 2nd amendment due", d: "2026-10-23" });
    expect(nextFor(m, get(5))).toMatchObject({ t: "Carpentry measure", d: "2026-10-24" });
    expect(nextFor(m, get(11))).toMatchObject({ t: "Site briefing", d: "2026-10-26" });
    expect(nextFor(m, get(6))).toMatchObject({ t: "3D waiting for client", d: null });
    expect(nextFor(m, get(1))).toMatchObject({ t: "2D due", d: "2026-10-24" });
  });
  it("counts each Design step filter and sorts unassigned first, soonest next", () => {
    const c = homeCounts(m);
    expect(c.all).toBe(7);
    expect(c.done + Object.values(c.steps).reduce((a, b) => a + b, 0)).toBe(7);
    expect(Object.keys(c.steps)).toEqual(designSteps(m).map(([k]) => k));
    for (const [k] of designSteps(m)) expect(homeList(m, `step:${k}`).length).toBe(c.steps[k]);
    expect(homeList(m, "done").length).toBe(c.done);
    expect(c.late).toBe(0);
    expect(c.week).toBe(4);
    expect(homeList(m, "all").map((p) => p.id)).toEqual([13, 4, 5, 1, 11, 6, 10]);
  });
  it("shows one word for the condition, and the full text on hover", () => {
    expect(homeRow(m, get(4)).word).toBe("Amendment");
    expect(homeRow(m, get(1)).word).toBe("Progress");
    expect(homeRow(m, get(6)).word).toBe("Waiting");
    expect(homeRow(m, get(13)).word).toBe("Pending");
    expect(homeRow(m, get(5)).word).toBe("Pending");
    expect(homeRow(m, get(1)).cond).toBe("C - 2D in progress");
  });
  it("uses the building as the tag", () => {
    expect(get(13).tag).toBe("Bukit Jalil The Park 2");
    expect(get(13).name).toBe("Bukit Jalil The Park 2 · Ms Tan");
  });
});

describe("deadline groups", () => {
  it("groups by days left and keeps the waiting, ready and to-do lists", () => {
    const g = deadlineGroups(m, "All");
    expect(g.late).toHaveLength(0);
    expect(g.week.map((x) => `${x.p.id}:${x.type === "appt" ? x.ak : x.k}`)).toEqual(["4:3", "1:2", "5:cm", "11:sb"]);
    expect(g.two).toHaveLength(0);
    expect(g.later.map((x) => x.p.id)).toEqual([11, 5]);
    expect(g.waiting.map((x) => `${x.p.id}:${x.k}`)).toEqual(["6:3"]);
    expect(g.ready.map((x) => `${x.p.id}:${x.k}`)).toEqual(["10:2"]);
    expect(g.todo.map((x) => `${x.p.id}:${x.k}`)).toEqual(["5:sb", "13:as"]);
  });
  it("shows only the chosen person's work, with no unassigned project in their to-do list", () => {
    const g = deadlineGroups(m, 2);
    expect(g.week.map((x) => x.p.id)).toEqual([5]);
    expect(g.waiting.map((x) => x.p.id)).toEqual([6]);
    expect(g.todo.map((x) => `${x.p.id}:${x.k}`)).toEqual(["5:sb"]);
    expect(items(m, 3).map((x) => x.p.id)).toEqual([1]);
  });
  it("shows 3D or 2D rows alone under the drawings filter, without bookings, handover or to-dos", () => {
    const g3 = deadlineGroups(m, "All", "3");
    expect(g3.week.map((x) => `${x.p.id}:${x.type === "appt" ? x.ak : x.k}`)).toEqual(["4:3"]);
    expect(g3.later).toHaveLength(0);
    expect(g3.waiting.map((x) => `${x.p.id}:${x.k}`)).toEqual(["6:3"]);
    expect(g3.ready).toHaveLength(0);
    expect(g3.todo).toHaveLength(0);
    const g2 = deadlineGroups(m, "All", "2");
    expect(g2.week.map((x) => `${x.p.id}:${x.type === "appt" ? x.ak : x.k}`)).toEqual(["1:2"]);
    expect(g2.waiting).toHaveLength(0);
    expect(g2.ready.map((x) => `${x.p.id}:${x.k}`)).toEqual(["10:2"]);
  });
  it("drops the design rows of a project past Design on the Projects list, as its Step says", () => {
    const steps = new Map([[4, "closed"], [6, "renovation"], [10, "handover"], [5, "ordering"], [1, "design"]]);
    const moved = buildModel(board([baron, trinity, lakeville, fresh, aster, legacy, riana]), steps);
    const g = deadlineGroups(moved, "All");
    expect(g.week.map((x) => `${x.p.id}:${x.type === "appt" ? x.ak : x.k}`)).toEqual(["1:2", "5:cm", "11:sb"]);
    expect(g.waiting).toHaveLength(0);
    expect(g.ready).toHaveLength(0);
    expect(g.todo.map((x) => `${x.p.id}:${x.k}`)).toEqual(["13:as"]);
    // The Projects list's Due reads the same: no design due or waiting left on a moved-on project.
    expect(nextFor(moved, moved.byId.get(4)!)).toBeNull();
    expect(nextFor(moved, moved.byId.get(6)!)).toBeNull();
    expect(nextFor(moved, moved.byId.get(1)!)).toMatchObject({ t: "2D due" });
  });
  it("asks for PO and bookings once 2D is approved", () => {
    const g = deadlineGroups(buildModel(board([{ ...trinity, poDoneOn: null, appointments: [] }])), "All");
    expect(g.todo.map((x) => x.k)).toEqual(["cm", "po"]);
  });
});

describe("progress and calendar", () => {
  it("lists a person's projects, furthest behind first", () => {
    expect(progressList(m, 2).map((p) => p.id)).toEqual([6, 5]);
  });
  it("lists what is coming up and what is on a picked day", () => {
    const up = listFor(m, "All", null);
    expect(up.title).toBe("Coming up");
    expect(up.events.map((e) => e.id)).toEqual(["ap|5|cm", "ap|11|sb"]);
    const day = listFor(m, "All", "2026-10-23");
    expect(day.title).toBe("23/10 · today");
    expect(day.due.map((x) => x.p.id)).toEqual([4]);
  });
  it("builds the month grid Monday first", () => {
    const cells = monthCells(2026, 9);
    expect(cells.filter((c) => c === null)).toHaveLength(4);
    expect(cells.findIndex((c) => c === 1)).toBe(3);
    expect(cells).toHaveLength(35);
  });
  it("pages months across the year and widens the board window only when needed", () => {
    expect(shiftMonth(2026, 11, 1)).toEqual({ y: 2027, m: 0 });
    expect(shiftMonth(2026, 0, -1)).toEqual({ y: 2025, m: 11 });
    expect(rangeFor(TODAY, 2026, 9)).toBeUndefined();
    expect(rangeFor(TODAY, 2027, 7)).toEqual({ from: "2026-08-24", to: "2027-08-31" });
    expect(rangeFor(TODAY, 2027, 8)).toEqual({ from: "2027-09-01", to: "2027-09-30" });
  });
});

describe("form checks", () => {
  it("adds the days to an amendment start", () => {
    expect(amendDue("2026-10-23", 3)).toBe("2026-10-26");
  });
  it("keeps the site briefing after the carpentry measure", () => {
    expect(bookIssue(get(11), "sb", "2026-10-14")).toBe("Site briefing must be after the carpentry measure (14/10)");
    expect(bookIssue(get(11), "sb", "2026-10-15")).toBeNull();
    expect(bookIssue(get(11), "cm", "2026-10-01")).toBeNull();
  });
});

describe("several 3D and 2D people", () => {
  const SI = { id: 5, name: "Siti Aminah" };
  const shared = project({
    id: 20, building: "Mont Kiara", unitNo: "M-3-1", customerName: "Ms Ong", start3dOn: "2026-10-15",
    person3d: YX, people3d: [YX, SI], person2d: AL, people2d: [AL, YT],
  });
  const b = board([shared]);
  b.people = [
    { ...JX, roles: [], position: "Interior designer", department: "Design", offered: true },
    { ...YT, roles: [], offered: true }, { ...YX, roles: [], offered: true }, { ...AL, roles: [], offered: true },
    { ...SI, roles: [], position: "3D artist", department: "Design", offered: true },
    { id: 9, name: "Old Notion name", roles: [], offered: false },
  ];
  const mm = buildModel(b);
  const p = mm.byId.get(20)!;

  it("keeps everyone, in order, and shows them as one name", () => {
    expect(p.team["3"].map((x) => x.name)).toEqual(["Yi Xuan", "Siti Aminah"]);
    expect(p.by["3"]).toEqual({ id: 3, name: "Yi Xuan, Siti Aminah" });
    expect(p.by["2"]?.name).toBe("Alex, Ying Tzy");
  });

  it("puts the project in each picked person's own calendar", () => {
    expect(items(mm, 5).map((x) => [x.p.id, x.k])).toEqual([[20, "3"]]);
    expect(items(mm, 3).map((x) => [x.p.id, x.k])).toEqual([[20, "3"]]);
    expect(progressList(mm, 2).map((x) => x.id)).toEqual([20]);
    expect(items(mm, 1)).toEqual([]);
  });

  it("puts the project in the card of everyone on any of its steps, by name", () => {
    expect(progressByPerson(mm).map((g) => [g.person?.name, g.projects.map((x) => x.id)])).toEqual([
      ["Alex", [20]], ["Jia Xin", [20]], ["Siti Aminah", [20]], ["Yi Xuan", [20]], ["Ying Tzy", [20]],
    ]);
  });

  it("keeps a project with nobody on it in a last card of its own", () => {
    const g = progressByPerson(m);
    expect(g[g.length - 1]).toMatchObject({ person: null, projects: [{ id: 13 }] });
    expect(g.find((x) => x.person?.id === 2)?.projects.map((x) => x.id)).toEqual(progressList(m, 2).map((x) => x.id));
  });

  it("reads an old unoffered row as the account of the same name, so Viewing that person finds its projects", () => {
    const oldAlex = { id: 40, name: "ALEX  GOH", roles: [], offered: false };
    const oldJx = { id: 41, name: "JIA XIN", roles: [], offered: false };
    const b = board([
      project({ id: 30, building: "Old", unitNo: "1", customerName: "A", lead: { id: 40, name: "ALEX  GOH" }, sitePic: { id: 41, name: "JIA XIN" } }),
      project({ id: 31, building: "Old", unitNo: "2", customerName: "B", lead: { id: 40, name: "ALEX  GOH" }, people3d: [{ id: 40, name: "ALEX  GOH" }, { id: 4, name: "alex goh" }] }),
    ]);
    b.people = [{ id: 4, name: "alex goh", roles: [], offered: true }, { id: 1, name: "JIAXIN", roles: [], offered: true }, oldAlex, oldJx];
    const x = buildModel(b);
    expect(progressList(x, 4).map((p) => p.id).sort()).toEqual([30, 31]);
    expect(progressList(x, 1).map((p) => p.id)).toEqual([30]);
    expect(progressList(x, 40)).toEqual([]);
    expect(progressByPerson(x).map((g) => [g.person?.id, g.projects.length])).toEqual([[4, 2], [1, 1]]);
    expect(x.byId.get(31)?.team["3"]).toEqual([{ id: 4, name: "alex goh" }]);
    expect(buildModel({ ...b, mePersonId: 40 }).mePersonId).toBe(4);
  });

  it("keeps an old row as itself when two offered people share its name", () => {
    const b = board([project({ id: 32, building: "Old", unitNo: "3", customerName: "C", lead: { id: 40, name: "Ali" }, sitePic: null })]);
    b.people = [{ id: 4, name: "Ali", roles: [], offered: true }, { id: 5, name: "ALI", roles: [], offered: true }, { id: 40, name: "Ali", roles: [], offered: false }];
    expect(progressList(buildModel(b), 40).map((p) => p.id)).toEqual([32]);
  });

  it("lists the offered people who report straight to a person, by name (YH, 23 Nov 2026)", () => {
    const b = board([]);
    b.people = [
      { id: 1, name: "JIAXIN", roles: [], offered: true }, { id: 41, name: "Jia Xin", roles: [], offered: false },
      { id: 3, name: "Yi Xuan", roles: [], offered: true, managerPersonId: 1 }, { id: 2, name: "Ying Tzy", roles: [], offered: true, managerPersonId: 41 },
      { id: 6, name: "Under Yi Xuan", roles: [], offered: true, managerPersonId: 3 }, { id: 7, name: "Gone", roles: [], offered: false, managerPersonId: 1 },
      { id: 8, name: "Self", roles: [], offered: true, managerPersonId: 8 },
    ];
    const x = buildModel(b);
    expect(reportsOf(x, 1)).toEqual([{ id: 3, name: "Yi Xuan" }, { id: 2, name: "Ying Tzy" }]);
    expect(reportsOf(x, 3)).toEqual([{ id: 6, name: "Under Yi Xuan" }]);
    expect(reportsOf(x, 8)).toEqual([]);
    expect(reportsOf(m, 1)).toEqual([]);
  });

  it("offers only people linked to an active account, but still names everyone", () => {
    expect(mm.people.map((x) => x.id)).toEqual([1, 2, 3, 4, 5]);
    expect(mm.everyone.find((x) => x.id === 9)?.offered).toBe(false);
    expect(mm.everyone.find((x) => x.id === 1)).toMatchObject({ position: "Interior designer", department: "Design" });
  });

  it("reads an older board with only the single person", () => {
    const old = buildModel(board([project({ id: 21, building: "X", unitNo: "1", customerName: "Y", person3d: SI })])).byId.get(21)!;
    expect(old.team["3"]).toEqual([SI]);
    expect(old.team["2"]).toEqual([JX]);
  });
});

describe("calendar entries (audit, 20 Nov 2026)", () => {
  const ev = (eid: number, onDate: string, type: string, done = false) => ({ id: eid, projectId: 5, onDate, atTime: "10:00", type, note: null, personId: 2, done });
  const withEvents = buildModel({ ...board([trinity]), events: [ev(1, "2026-10-20", "client"), ev(2, "2026-10-23", "client"), ev(3, "2026-10-30", "carpentry"), ev(4, "2026-10-21", "unknown_type")] });
  const byId = (eid: number) => withEvents.events.find((e) => e.eventId === eid);

  it("marks a booked work done once its day has passed, as an appointment is", () => {
    expect(byId(1)?.done).toBe(true);
    expect(byId(2)?.done).toBe(false);
    expect(byId(3)?.done).toBe(false);
  });

  it("leaves a type that is not a bookable work as it is stored", () => {
    expect(byId(4)?.done).toBe(false);
  });

  it("keeps the booking's own date and time (no time zone shift)", () => {
    expect(byId(2)).toMatchObject({ d: "2026-10-23", t: "10:00" });
    expect(listFor(withEvents, 2, "2026-10-23").events.map((e) => e.eventId)).toEqual([2]);
  });
});

describe("a booking for several people (owner, 22 Nov 2026)", () => {
  const two = buildModel({
    ...board([{ ...trinity, appointments: [{ kind: "carpentry_measure", onDate: "2026-10-24", atTime: "10:00:00", personId: 2, personIds: [2, 4], withText: null, whoText: "Ah Seng", doneAt: null }] }]),
    events: [{ id: 7, projectId: 5, onDate: "2026-10-23", atTime: "09:00", type: "client", note: null, personId: 1, personIds: [1, 3], whoText: "Mr Lim", done: false }],
  });

  it("shows a work on each picked person's own calendar, and on nobody else's", () => {
    expect(listFor(two, 1, "2026-10-23").events.map((e) => e.eventId)).toEqual([7]);
    expect(listFor(two, 3, "2026-10-23").events.map((e) => e.eventId)).toEqual([7]);
    expect(listFor(two, 2, "2026-10-23").events.map((e) => e.eventId)).toEqual([]);
  });

  it("shows an appointment on each picked person's own calendar", () => {
    const on = (who: number) => listFor(two, who, "2026-10-24").events.filter((e) => e.appt).length;
    expect([on(2), on(4), on(1)]).toEqual([1, 1, 0]);
    expect(deadlineGroups(two, 4).week.concat(deadlineGroups(two, 4).late, deadlineGroups(two, 4).two, deadlineGroups(two, 4).later).some((x) => x.type === "appt")).toBe(true);
  });

  it("names everyone going, then the typed name", () => {
    const ev = two.events.find((e) => e.eventId === 7);
    expect(ev && whoName(ev)).toBe("Jia Xin, Yi Xuan, Mr Lim");
  });

  it("reads a booking from an older server by its one person", () => {
    const old = buildModel({ ...board([trinity]), events: [{ id: 8, projectId: 5, onDate: "2026-10-23", atTime: null, type: "client", note: null, personId: 2, done: false }] });
    expect(old.events[0].people).toEqual([YT]);
  });
});

describe("design rules from the 2D/3D spec", () => {
  const v1 = file("3d", 1, "2026-10-10");
  const base = project({ id: 77, building: "Sateria", unitNo: "E-33A-05", customerName: "Ms Azlin", start3dOn: "2026-10-05", files: [v1] });
  const firstOf = (model: BoardModel): DesignProject => {
    const first = model.projects.at(0);
    if (!first) throw new Error("the board has no project");
    return first;
  };
  const note = (n: number, notedOn: string) => ({ id: 900 + n, kind: "3d" as const, notedOn, closedOn: null, days: null });

  it("normal staff need approval while an amendment is open or the stage has 3", () => {
    const open = buildModel(board([{ ...base, notes: [note(1, "2026-10-12")] }]));
    expect(amendmentNeedsApproval(open, firstOf(open), "3")).toBe(true);
    const answered = (n: number) => ({ ...note(n, "2026-10-12"), closedOn: "2026-10-13" });
    const three = buildModel(board([{ ...base, notes: [answered(1), answered(2), answered(3)] }]));
    expect(amendmentNeedsApproval(three, firstOf(three), "3")).toBe(true);
    const fresh = buildModel(board([base]));
    expect(amendmentNeedsApproval(fresh, firstOf(fresh), "3")).toBe(false);
  });

  it("a higher role never needs approval", () => {
    const model = buildModel({ ...board([{ ...base, notes: [note(1, "2026-10-12")] }]), canOverrideDesign: true });
    expect(amendmentNeedsApproval(model, firstOf(model), "3")).toBe(false);
  });

  it("the clock keeps the days left from the day the version went in", () => {
    const model = buildModel(board([base]));
    const progress = stage(model, firstOf(model), "3");
    expect(progress.st).toBe("wait");
    if (progress.st === "wait") expect(pausedDaysLeft(progress.r)).toBe(5);
  });

  it("a skipped stage is done and a received second payment ticks its step", () => {
    const model = buildModel(board([{ ...base, files: [], skipped: { "3d": "2026-10-20" }, secondPaymentReceived: true }]));
    const project = firstOf(model);
    expect(stage(model, project, "3").st).toBe("ok");
    expect(stepDone(model, project, "w3d")).toBe(true);
    expect(stepDone(model, project, "payment_2")).toBe(true);
    expect(secondPaymentText(project)).toBe("Received");
    expect(secondPaymentText({ ...project, secondPaymentWaitsFinance: true })).toBe("Finance to confirm");
  });
});

