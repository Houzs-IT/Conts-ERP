// DC-01 (security audit, 15 Dec 2026): GET /api/projects/attachments/:key handed ANY signed-in engine user ANY object
// in the shared bucket by key (mail/<id>/..., doc-pdfs/..., slips/..., another company's projects/<id>/...), with a
// public one-day cache header. Driven through the real projects router over a stand-in database (in-memory SQLite) and
// a stand-in bucket. Synthetic ZZTEST data only.
import Database from "better-sqlite3";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import projects from "../src/routes/projects";
import { parseAttachmentKey } from "../src/routes/lib/attachment-access";

const OURS = 2;
const THEIRS = 1;

const DDL = `
CREATE TABLE projects (id integer primary key, company_id integer, pic_id integer, created_by integer,
  setup_driver_user_id integer, setup_helper_1_id integer, setup_helper_2_id integer,
  dismantle_driver_user_id integer, dismantle_helper_1_id integer, dismantle_helper_2_id integer,
  setup_crew text, dismantle_crew text);
CREATE TABLE project_checklist (id integer primary key, project_id integer, company_id integer);
CREATE TABLE project_phase_photos (id integer primary key, project_id integer, phase text, r2_key text, content_type text, caption text, uploaded_by integer);
`;

let raw: Database.Database;
const DB = {
  prepare(sql: string) {
    const st = raw.prepare(sql);
    const exec = (v: unknown[]) => ({
      first: async () => (st.reader ? st.get(...(v as never[])) : (st.run(...(v as never[])), undefined)) ?? null,
      run: async () => {
        const r = st.run(...(v as never[]));
        return { meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } };
      },
      all: async () => ({ results: st.all(...(v as never[])) }),
    });
    return { ...exec([]), bind: (...v: unknown[]) => exec(v) };
  },
};

/** Every object exists, so a 404 can only come from the access check. */
const BUCKET = {
  get: async (key: string) => ({
    body: new Response(`ZZTEST bytes of ${key}`).body,
    httpMetadata: { contentType: "application/pdf" },
  }),
};

type Who = { id: number; name: string; permissions: string[]; page_access: Record<string, string>; position_id?: number | null; role_name?: string };
const CLERK: Who = { id: 11, name: "ZZTEST Clerk", permissions: [], page_access: {}, role_name: "Conts: staff 00000001" };
const VIEWER: Who = { id: 12, name: "ZZTEST Viewer", permissions: [], page_access: { "projects.list": "partial" }, role_name: "Conts: staff 00000002" };
const CREW: Who = { id: 13, name: "ZZTEST Driver", permissions: [], page_access: {}, role_name: "Conts: staff 00000003" };

async function get(path: string, who: Who, init: RequestInit = {}) {
  const outer = new Hono<any>();
  outer.use("*", async (c: any, next: any) => {
    c.set("companyId", OURS);
    c.set("allowedCompanyIds", [OURS]);
    c.set("user", { ...who, position_id: who.position_id ?? null, permissions_set: new Set(who.permissions) });
    await next();
  });
  outer.route("/", projects);
  return outer.request(path, init, { DB, POD_BUCKET: BUCKET } as any);
}

beforeEach(() => {
  raw = new Database(":memory:");
  raw.exec(DDL);
  raw.prepare("INSERT INTO projects (id, company_id, setup_driver_user_id) VALUES (5, ?, 13)").run(OURS);
  raw.prepare("INSERT INTO projects (id, company_id) VALUES (6, ?)").run(THEIRS);
  raw.prepare("INSERT INTO project_checklist (id, project_id, company_id) VALUES (40, 5, ?)").run(OURS);
  raw.prepare("INSERT INTO project_checklist (id, project_id, company_id) VALUES (41, 6, ?)").run(THEIRS);
  raw.prepare("INSERT INTO project_phase_photos (id, project_id, r2_key) VALUES (1, 5, 'slips/2026/12/zztest-pod.jpg')").run();
});

describe("DC-01: the attachment stream serves only project files the caller may open", () => {
  it("refuses a mail attachment to a clerk with no project or mail access (the reported exploit)", async () => {
    const res = await get("/attachments/mail/1234/0-invoice.pdf", CLERK);
    expect(res.status).toBe(404);
  });

  it("refuses keys outside the project allowlist, even to a project viewer", async () => {
    for (const key of ["mail/1234/0-invoice.pdf", "doc-pdfs/SO-1.pdf", "brands/logo-1-1.png", "slips/2026/12/zztest-unfiled.jpg", "zztest.pdf"]) {
      expect((await get(`/attachments/${key}`, VIEWER)).status, key).toBe(404);
    }
  });

  it("refuses another company's project, task and phase files", async () => {
    for (const key of ["projects/6/floorplan-1.pdf", "task-attach/41/1-abc.pdf", "project-phase-photos/6/setup/1-x.jpg"]) {
      expect((await get(`/attachments/${key}`, VIEWER)).status, key).toBe(404);
    }
  });

  it("refuses '..' and encoded separators", async () => {
    for (const path of [
      "/attachments/projects/5/..%2F..%2Fmail%2F1%2F0-a.pdf",
      "/attachments/projects%2F5%2Ffloorplan-1.pdf",
      "/attachments/projects/5/%2e%2e/x.pdf",
      "/attachments/projects/5/a%5c..%5cmail.pdf",
      "/attachments/projects/5/%252e%252e/x.pdf",
    ]) {
      expect((await get(path, VIEWER)).status, path).toBe(404);
    }
    expect(parseAttachmentKey("projects/5/../../mail/1/a.pdf")).toBeNull();
    expect(parseAttachmentKey("projects/5//a.pdf")).toBeNull();
    expect(parseAttachmentKey("projects/5/a\\b.pdf")).toBeNull();
  });

  it("refuses a project file to a signed-in user who may not open projects", async () => {
    expect((await get("/attachments/projects/5/floorplan-1.pdf", CLERK)).status).toBe(404);
  });

  it("keeps legitimate previews: own project, task, phase and filed POD photo, with a private no-store answer", async () => {
    for (const key of ["projects/5/floorplan-1.pdf", "task-attach/40/1-abc.pdf", "project-phase-photos/5/setup/1-x.jpg", "slips/2026/12/zztest-pod.jpg"]) {
      const res = await get(`/attachments/${key}`, VIEWER);
      expect(res.status, key).toBe(200);
      expect(res.headers.get("cache-control"), key).toBe("private, no-store");
      expect(await res.text()).toBe(`ZZTEST bytes of ${key}`);
    }
  });

  it("lets a crew member see the phase photos of the event they work on, and nothing on another", async () => {
    expect((await get("/attachments/project-phase-photos/5/setup/1-x.jpg", CREW)).status).toBe(200);
    expect((await get("/attachments/project-phase-photos/6/setup/1-x.jpg", CREW)).status).toBe(404);
  });

  it("keeps ledger receipts from a Conts account whose money is hidden", async () => {
    expect((await get("/attachments/projects/5/ledger-1.pdf", VIEWER)).status).toBe(404);
    const finance = { ...VIEWER, page_access: { ...VIEWER.page_access, "projects.finances": "partial" } };
    expect((await get("/attachments/projects/5/ledger-1.pdf", finance)).status).toBe(200);
  });

  it("files only this project's own phase-photo upload, so the slips/ rule cannot be fed another key", async () => {
    const admin: Who = { id: 1, name: "ZZTEST Admin", permissions: ["*"], page_access: {} };
    const file = (r2_key: string) =>
      get("/5/phase-photos", admin, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phase: "setup", r2_key }) });
    for (const key of ["mail/1234/0-invoice.pdf", "slips/2026/12/zztest-other.jpg", "project-phase-photos/6/setup/1-x.jpg"]) {
      expect((await file(key)).status, key).toBe(400);
    }
    expect(raw.prepare("SELECT COUNT(*) AS n FROM project_phase_photos").get()).toEqual({ n: 1 });
    expect((await file("project-phase-photos/5/setup/2-y.jpg")).status).toBe(200);
  });
});
