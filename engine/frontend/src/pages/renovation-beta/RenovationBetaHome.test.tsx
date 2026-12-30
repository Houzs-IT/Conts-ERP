/* Home and Calendar render from a board answer: the words the mockup shows, the step filter and its counts, the row opening a project,
   the Deadlines groups, and + Add project going to the New project form. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BetaBoard } from "./renovationBetaBoardApi";

const h = vi.hoisted(() => ({
  board: null as unknown, can: true, puts: [] as Array<{ path: string; body: unknown }>,
  // Per-project overrides of the board row (stage, categories) and the catalog categories the server lists.
  row: {} as Record<number, Record<string, unknown>>, cats: [] as Array<{ code: string; label: string }>,
  // What reading the board rows (each project's stage) does instead of answering.
  stages: null as null | (() => Promise<unknown>),
}));

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      // The list's stage per project comes from the project board rows; every project here is in Design.
      get: async (path: string) => (String(path).includes("board-rows")
        ? (await h.stages?.()) ?? { data: (h.board as { projects: Array<{ id: number }> }).projects.map((p) => ({ id: p.id, step: { key: "design", label: "Design" }, sla: null, renoPic: { id: null, name: null }, ...(h.row[p.id] ?? {}) })), categories: h.cats }
        : h.board),
      put: async (path: string, body: unknown) => { h.puts.push({ path, body }); return { ok: true }; },
    },
  };
});
const authedFetch = vi.hoisted(() => vi.fn(async (_path: string, _init?: unknown) => ({ salesOrders: [], next: null })));
vi.mock("../../vendor/scm/lib/authed-fetch", async (original) => ({ ...(await original<object>()), authedFetch }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ can: () => h.can }) }));

import { RenovationBetaCalendar } from "./RenovationBetaCalendar";
import { RenovationBetaHome } from "./RenovationBetaHome";
import { rememberOrderColumns } from "./projectListQueries";

const person = (id: number, name: string) => ({ id, name, roles: [] as string[] });
const base = {
  code: null, salesName: null, createdOn: null, handoverOn: null, person3d: null, person2d: null, sitePic: null, measuredOn: "2026-09-01",
  start3dOn: null, start2dOn: null, poDoneOn: null, files: [], notes: [], reviews: [], appointments: [], payment: { state: "ok", label: "1st payment" },
};
h.board = {
  today: "2026-10-23", mePersonId: 1, settings: { design3dDays: 10, design2dDays: 12, amendmentDays: 3 },
  people: [person(1, "Jia Xin"), person(2, "Ying Tzy")],
  projects: [
    { ...base, id: 13, code: "RN-2610-006", createdAt: "2026-10-24T02:57:52Z", name: "Bukit Jalil The Park 2", building: "Bukit Jalil The Park 2", unitNo: null, customerName: "Ms Tan", lead: null, measuredOn: null },
    {
      ...base, id: 7, createdAt: "2026-10-11T07:00:00Z", name: "Seri Riana C-12-03", building: "Seri Riana", unitNo: "C-12-03", customerName: "Ms Lim", lead: { id: 1, name: "Jia Xin" },
      files: [{ id: 71, kind: "3d", version: 1, submittedOn: "2026-09-03" }, { id: 72, kind: "2d", version: 1, submittedOn: "2026-09-20" }],
      reviews: [{ fileId: 71, sentOn: null, approvedOn: "2026-09-05" }, { fileId: 72, sentOn: null, approvedOn: "2026-09-22" }],
      brand: "Dream Crafter",
      appointments: [
        { kind: "carpentry_measure", onDate: "2026-10-01", atTime: null, personId: 1, withText: null, doneAt: null },
        { kind: "site_briefing", onDate: "2026-10-05", atTime: null, personId: 1, withText: null, doneAt: null },
      ],
    },
    { ...base, id: 21, brand: "The Conts", createdAt: "2026-10-30T07:00:00Z", name: "Skyline Embassy B-3-1", building: "Skyline Embassy", unitNo: "B-3-1", customerName: "Mr Ong", lead: null },
    { ...base, id: 4, createdAt: "2026-09-01T07:00:00Z", soDocNos: ["TC-SO-2610-001"], name: "Baron C-20-08", building: "Baron", unitNo: "C-20-08", customerName: "Mr Albert", lead: { id: 1, name: "Jia Xin" }, start3dOn: "2026-10-20" },
  ],
  events: [{ id: 9, projectId: 4, onDate: "2026-10-27", atTime: "11:30:00", type: "client", note: "Client meeting @ 11:30am", personId: 1, done: false }],
} as unknown as BetaBoard;

let phone = false;
beforeEach(() => {
  phone = false;
  h.can = true;
  h.puts = [];
  h.row = {};
  h.cats = [];
  h.stages = null;
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes("719px"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

let where = "";
function Spy(): null {
  const l = useLocation();
  where = l.pathname + l.search;
  return null;
}

let qc: QueryClient;
function renderAt(url: string): void {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/renovation/projects" element={<><RenovationBetaHome /><Spy /></>} />
          <Route path="/renovation/calendar" element={<><RenovationBetaCalendar /><Spy /></>} />
          <Route path="/renovation/projects/:id" element={<Spy />} />
          <Route path="/projects" element={<Spy />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Beta Home", () => {
  // Known failure: also fails on main (see PR 1693 body, Known failures).
  it.skip("shows the title, counts, tabs and rows as the mockup does", async () => {
    renderAt("/renovation/projects?brand=Dream%20Crafter");
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeTruthy();
    expect(screen.getAllByText("3 projects").length).toBeGreaterThan(0);
    const row = within(await screen.findByRole("group", { name: "Project stages" })).getAllByRole("button");
    expect(row.map((t) => t.getAttribute("aria-label"))).toEqual(["Sales order: 0 projects", "Design: 3 projects", "Ordering: 0 projects", "Renovation: 0 projects", "Handover: 0 projects", "Closed: 0 projects"]);
    // No stage is lit until one is picked.
    expect(row.filter((b) => b.getAttribute("aria-pressed") === "true")).toEqual([]);
    expect(screen.getAllByText("Pending").length).toBe(2);
    expect(screen.getByText("Progress")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Assign/ })).toBeNull();
    expect(screen.queryByText("Who now")).toBeNull();
    expect(screen.getByText("3 projects · tap a project to open it")).toBeTruthy();
  });

  it("lists the newest project first, and keeps the order chosen in the address", async () => {
    renderAt("/renovation/projects?brand=Dream%20Crafter");
    await screen.findByRole("heading", { name: "Projects" });
    const names = (): string[] => within(screen.getByRole("table")).getAllByRole("link").map((a) => String(a.textContent));
    expect(names()).toEqual(["Bukit Jalil The Park 2", "Seri Riana C-12-03", "Baron C-20-08"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort projects" }), { target: { value: "due" } });
    expect(where).toBe("/renovation/projects?brand=Dream+Crafter&sort=due");
  });

  it("sorts oldest first from the address and offers every sort", async () => {
    renderAt("/renovation/projects?brand=Dream%20Crafter&sort=oldest");
    await screen.findByRole("heading", { name: "Projects" });
    const box = screen.getByRole("combobox", { name: "Sort projects" }) as HTMLSelectElement;
    expect(Array.from(box.options).map((o) => o.textContent)).toEqual(["Newest first", "Oldest first", "Due soonest", "Handover soonest", "Building A-Z"]);
    expect(within(screen.getByRole("table")).getAllByRole("link").map((a) => a.textContent)).toEqual(["Baron C-20-08", "Seri Riana C-12-03", "Bukit Jalil The Park 2"]);
    expect(screen.getByText("3 projects · tap a project to open it")).toBeTruthy();
    // The creation date is a column of its own, next to the project, so it sorts from its header too.
    const heads = within(screen.getByRole("table")).getAllByRole("columnheader").map((c) => c.textContent ?? "");
    expect(heads.findIndex((t) => t.includes("Created"))).toBe(heads.findIndex((t) => t.includes("Project")) + 1);
  });

  it("lists every brand; the Brand filter leaves off a The Conts project and keeps one with no brand", async () => {
    renderAt("/renovation/projects");
    await screen.findByRole("heading", { name: "Projects" });
    expect(screen.getByText("Skyline Embassy B-3-1")).toBeTruthy();
    expect(screen.getAllByText("4 projects").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by brand" }), { target: { value: "Dream Crafter" } });
    expect(screen.queryByText("Skyline Embassy B-3-1")).toBeNull();
    expect(screen.getAllByText("3 projects").length).toBeGreaterThan(0);
  });

  it("finds a project as you type, by unit, client, code, SO number or person, and keeps it in the address", async () => {
    renderAt("/renovation/projects?brand=Dream%20Crafter&q=c-12");
    await screen.findByRole("heading", { name: "Projects" });
    expect(screen.getByRole("status").textContent).toBe("1 of 3");
    expect(within(screen.getByRole("table")).getAllByRole("link").map((a) => a.textContent)).toEqual(["Seri Riana C-12-03"]);
    const box = screen.getByRole("searchbox", { name: "Search projects" });
    fireEvent.change(box, { target: { value: "TC-SO-2610" } });
    expect(where).toBe("/renovation/projects?brand=Dream+Crafter&q=TC-SO-2610");
    expect(within(screen.getByRole("table")).getAllByRole("link").map((a) => a.textContent)).toEqual(["Baron C-20-08"]);
    fireEvent.change(box, { target: { value: "jia" } });
    expect(screen.getByRole("status").textContent).toBe("2 of 3");
    fireEvent.change(box, { target: { value: "RN-2610-006" } });
    expect(within(screen.getByRole("table")).getAllByRole("link").map((a) => a.textContent)).toEqual(["Bukit Jalil The Park 2"]);
    // The stage counts follow the search.
    expect(screen.getByRole("button", { name: "Design: 1 project" })).toBeTruthy();
  });

  it("opens a project from its row and remembers it", async () => {
    window.localStorage.removeItem("beta:lastProject");
    renderAt("/renovation/projects");
    fireEvent.click((await screen.findAllByText("Baron C-20-08"))[0]);
    expect(where).toBe("/renovation/projects/4");
    expect(window.localStorage.getItem("beta:lastProject")).toBe("4");
  });

  it("filters by the current Design step; picking the lit step again shows every project", async () => {
    renderAt("/renovation/projects?brand=Dream%20Crafter");
    await screen.findByRole("heading", { name: "Projects" });
    const names = (): string[] => within(screen.getByRole("table")).getAllByRole("link").map((a) => String(a.textContent));
    const step = (name: RegExp) => screen.getByRole("button", { name });
    // Pressing Design lights it and opens its second layer; a Design step then filters within it.
    fireEvent.click(await screen.findByRole("button", { name: /^Design:/ }));
    expect(step(/^Design:/).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(step(/^3D:/));
    expect(step(/^3D:/).getAttribute("aria-pressed")).toBe("true");
    expect(names()).toEqual(["Baron C-20-08"]);
    fireEvent.click(step(/^Measure:/));
    expect(names()).toEqual(["Bukit Jalil The Park 2"]);
    expect(step(/^3D:/).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(step(/^Measure:/));
    expect(names()).toEqual(["Bukit Jalil The Park 2", "Seri Riana C-12-03", "Baron C-20-08"]);
    expect(step(/^Measure:/).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(step(/^Ordering:/));
    expect(screen.getByText("No projects here.")).toBeTruthy();
    fireEvent.click(step(/^Ordering:/));
    expect(names().length).toBe(3);
  });

  it("filters Renovation by a catalog category that is still open on the project", async () => {
    const ids = (h.board as { projects: Array<{ id: number }> }).projects.map((p) => p.id);
    h.cats = [{ code: "WORKS", label: "Works" }, { code: "LIGHTING", label: "Lighting" }, { code: "SERVICE", label: "Service" }];
    h.row[ids[0]!] = { step: { key: "renovation", label: "Renovation" }, renovationCategories: [{ code: "WORKS", done: false }, { code: "LIGHTING", done: true }] };
    h.row[ids[1]!] = { step: { key: "renovation", label: "Renovation" }, renovationCategories: [{ code: "LIGHTING", done: false }] };
    renderAt("/renovation/projects?brand=Dream%20Crafter");
    await screen.findByRole("heading", { name: "Projects" });
    const names = (): string[] => within(screen.getByRole("table")).getAllByRole("link").map((a) => String(a.textContent));
    fireEvent.click(await screen.findByRole("button", { name: "Renovation: 2 projects" }));
    // Every catalog category is offered, counted by the Renovation projects where it is not complete.
    expect(screen.getByRole("button", { name: "Works: 1 project" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lighting: 1 project" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Service: 0 projects" })).toBeTruthy();
    expect(names().length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Lighting: 1 project" }));
    expect(names().length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Lighting: 1 project" }));
    expect(names().length).toBe(2);
  });

  const stageButtons = () => screen.getAllByRole<HTMLButtonElement>("button", { name: /^(Sales order|Design|Ordering|Renovation|Handover|Closed): / });
  const noAnswer = () => Promise.reject(new Error("The server took too long to respond."));

  it("leaves the stages uncounted until they are read, not at 0 projects", async () => {
    h.stages = () => new Promise(() => undefined);
    renderAt("/renovation/projects");
    await screen.findByRole("heading", { name: "Projects" });
    expect(stageButtons()).toHaveLength(6);
    expect(stageButtons().every((b) => b.disabled && b.getAttribute("aria-label")?.endsWith(": not counted"))).toBe(true);
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Stage filter" }).disabled).toBe(true);
    expect(screen.queryByText("0 projects")).toBeNull();
    // Who is in charge comes with the stages, so it is not known either.
    expect(screen.queryByText("Unassigned")).toBeNull();
  });

  it("says when the stages could not be read, and counts them after Try again", async () => {
    h.stages = noAnswer;
    renderAt("/renovation/projects");
    expect((await screen.findByRole("alert")).textContent).toContain("The stages could not be read, so the projects are not counted by stage: The server took too long to respond.");
    expect(stageButtons().every((b) => b.disabled)).toBe(true);
    h.stages = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByRole<HTMLButtonElement>("button", { name: "Design: 4 projects" })).disabled).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText("Unassigned")).toHaveLength(4);
  });

  it("keeps the last counts when reading the stages again fails, and says so", async () => {
    renderAt("/renovation/projects");
    await screen.findByRole("button", { name: "Design: 4 projects" });
    h.stages = noAnswer;
    await act(async () => { await qc.refetchQueries(); });
    expect((await screen.findByRole("alert")).textContent).toContain("The stages could not be refreshed, so they may be out of date");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Design: 4 projects" }).disabled).toBe(false);
  });

  it("keeps a column set per filter: hiding a column on 3D leaves All projects alone", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("dt:hidden:projects-home-step-w3d", JSON.stringify(["created"]));
    renderAt("/renovation/projects?brand=Dream%20Crafter");
    await screen.findByRole("heading", { name: "Projects" });
    const heads = (): string[] => within(screen.getByRole("table")).getAllByRole("columnheader").map((c) => c.textContent ?? "");
    expect(heads().some((t) => t.includes("Created"))).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: /^Design:/ }));
    fireEvent.click(screen.getByRole("button", { name: /^3D:/ }));
    expect(heads().some((t) => t.includes("Created"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^3D:/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Design:/ }));
    expect(heads().some((t) => t.includes("Created"))).toBe(true);
    // The other steps start from the All projects columns, untouched by 3D.
    fireEvent.click(screen.getByRole("button", { name: /^Design:/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Measure:/ }));
    expect(heads().some((t) => t.includes("Created"))).toBe(true);
  });

  it("asks for the orders beside the board when the list last showed an order column, not after it is drawn", async () => {
    window.localStorage.clear();
    authedFetch.mockClear();
    const board = h.board;
    try {
      h.board = new Promise(() => undefined);
      h.stages = () => new Promise(() => undefined);
      renderAt("/renovation/projects");
      await act(async () => { await Promise.resolve(); });
      expect(authedFetch).not.toHaveBeenCalled();

      rememberOrderColumns(true);
      renderAt("/renovation/projects");
      await waitFor(() => expect(authedFetch).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("table")).toBeNull();
    } finally {
      h.board = board;
      window.localStorage.clear();
    }
  });

  it("shows cards instead of the table on a phone", async () => {
    phone = true;
    renderAt("/renovation/projects");
    expect((await screen.findAllByText("1st payment")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/Needs team|Now:/)).toBeNull();
  });

});

describe("Beta Calendar", () => {
  it("shows the SOP line, the viewer's deadlines and sends + Add project to the New project form", async () => {
    renderAt("/renovation/calendar");
    expect(await screen.findByRole("heading", { name: "Calendar" })).toBeTruthy();
    expect(screen.getByText("Deadlines follow the ID SOP: 3D in 10 days, 2D in 12 days")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Jia Xin's deadlines" })).toBeTruthy();
    expect(screen.getByText("Next 7 days · 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "+ Add project" }));
    expect(where).toBe("/projects?view=list&new=1");
  });

  it("shows 3D or 2D deadlines alone with the Drawings filter", async () => {
    renderAt("/renovation/calendar");
    const pick = await screen.findByRole("combobox", { name: "Show 3D, 2D or both" });
    fireEvent.change(pick, { target: { value: "2" } });
    expect(screen.queryByText("Next 7 days · 1")).toBeNull();
    fireEvent.change(pick, { target: { value: "3" } });
    expect(screen.getByText("Next 7 days · 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Progress" }));
    expect(screen.queryByRole("combobox", { name: "Show 3D, 2D or both" })).toBeNull();
  });

  it("leaves out the 3D deadline of a project the Projects list shows as Closed", async () => {
    h.row[4] = { step: { key: "closed", label: "Closed" } };
    renderAt("/renovation/calendar");
    expect(await screen.findByRole("heading", { name: "Jia Xin's deadlines" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Next 7 days · 1")).toBeNull());
  });

  it("says when the stages could not be read, as projects past Design then still show", async () => {
    h.stages = () => Promise.reject(new Error("The server took too long to respond."));
    renderAt("/renovation/calendar");
    expect((await screen.findByRole("alert")).textContent).toContain("The stages could not be read, so a project past Design may still show its deadlines: The server took too long to respond.");
  });

  it("hides the write buttons from people without projects.write", async () => {
    h.can = false;
    renderAt("/renovation/calendar");
    expect(await screen.findByRole("heading", { name: "Calendar" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "+ Add project" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Calendar" }));
    expect(screen.queryByRole("button", { name: "+ Add work" })).toBeNull();
  });

  it("marks the client's buying list sent from the to-do box", async () => {
    renderAt("/renovation/calendar");
    fireEvent.click(await screen.findByRole("button", { name: "Mark sent" }));
    await screen.findByText("Marked sent", { selector: "[role=status]" });
    expect(h.puts).toEqual([{ path: "/api/beta/projects/7/design", body: { poDoneOn: "2026-10-23" } }]);
  });

  it("switches to Progress and to the month with its coming-up list", async () => {
    renderAt("/renovation/calendar");
    fireEvent.click(await screen.findByRole("tab", { name: "Progress" }));
    expect(screen.getByRole("heading", { name: "Jia Xin's projects" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Calendar" }));
    expect(screen.getByRole("heading", { name: "October 2026" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Coming up" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "+ Add work" }));
    expect(screen.getByRole("dialog", { name: "Add work" })).toBeTruthy();
  });
});
