/* A project's VOs in two words, counted one way (owner, 26 Dec 2026; walk W2-14: one project read "1 open" on the list,
   "VO 2 of 3 approved" on the Overview and "VOs 3 - 2 in force - 1 pending" on the VO tab). One fixture goes through the
   VO tab's count (betaVoPo voCounts) and the project list / Overview count (load.ts loadVoCounts); they must agree. */
import { describe, expect, it } from "vitest";
import { voCounts, type VoRow } from "./betaVoPo";
import { loadVoCounts, type Db } from "./load";
import { amendmentStatus, renoVoStatus, voTally } from "./voWords";

/* SO-1's VOs as the two tables hold them: a renovation VO approved, one sent to the client, one draft, one cancelled; an
   amendment recorded (approved), one requested, one withdrawn. An amendment a VO raised is that VO: the query leaves it
   out (checked below). */
const RENO = [
  { so_doc_no: "SO-1", kind: "vo", status: "APPROVED", resolution: null, n: 1 },
  { so_doc_no: "SO-1", kind: "vo", status: "SENT", resolution: null, n: 1 },
  { so_doc_no: "SO-1", kind: "vo", status: "DRAFT", resolution: null, n: 1 },
  { so_doc_no: "SO-1", kind: "vo", status: "CANCELLED", resolution: null, n: 1 },
];
const AMENDMENTS = [
  { so_doc_no: "SO-1", kind: "amendment", status: "SO_APPROVED", resolution: null, n: 1 },
  { so_doc_no: "SO-1", kind: "amendment", status: "REQUESTED", resolution: null, n: 1 },
  { so_doc_no: "SO-1", kind: "amendment", status: "REJECTED", resolution: "Withdrawn by sales", n: 1 },
];

/** A database that answers the VO count query with the rows above (the UNION of both tables, as the query reads them). */
const db = (asked: string[]): Db => ({
  prepare: (sql: string) => {
    asked.push(sql);
    const stmt = { bind: () => stmt, all: async () => ({ results: [...RENO, ...AMENDMENTS] }), first: async () => null, run: async () => ({}) };
    return stmt as unknown as ReturnType<Db["prepare"]>;
  },
});

const row = (bucket: VoRow["bucket"]): VoRow => ({
  key: "", label: "", source: "renovation", no: "", soDocNo: "SO-1", title: null, status: "", statusLabel: "", bucket, date: null, raisedBy: null,
  approvedBy: null, approvedAt: null, recorded: false, netSen: 0, href: "", lines: [],
});

describe("VO counts: approved and draft, one tally", () => {
  it("the tally leaves closed VOs out of the count", () => {
    expect(voTally(["approved", "pending", "pending", "closed"])).toEqual({ count: 3, approved: 1, draft: 2, closed: 1 });
  });

  it("the project list and Overview count what the VO tab counts, for one fixture", async () => {
    const asked: string[] = [];
    const listed = (await loadVoCounts(db(asked), ["SO-1"]))!.get("SO-1")!;
    const tab = voCounts([
      ...RENO.map((r) => row(renoVoStatus(r.status)[1])),
      ...AMENDMENTS.map((a) => row(amendmentStatus(a.status, a.resolution)[1])),
    ]);
    expect(tab).toEqual({ approved: 2, pending: 3, closed: 2 });
    expect(listed).toEqual({ count: tab.approved + tab.pending, approved: tab.approved });
    /* The order's own amendments are read, and one a VO raised is that VO's, as on the VO tab. */
    expect(asked[0]).toMatch(/FROM scm\.so_amendments a/);
    expect(asked[0]).toMatch(/NOT EXISTS \(SELECT 1 FROM scm\.reno_variation_orders v WHERE v\.amendment_id = a\.id\)/);
  });
});
