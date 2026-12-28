/* Experience walk W2-25 / W2-44: site staff who opened Projects > Defects from the menu had no way to report a problem;
   defects started only inside a project's Defects tab. The queue now has "+ Report a problem": it asks which project,
   then opens that project's Defects tab with its report form open (?report=1). */
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ canWrite: true }));

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  const project = (id: number, name: string, customerName: string, building: string, unitNo: string) => ({
    id, code: `RN-${id}`, name, building, unitNo, customerName, salesName: null, createdOn: null, handoverOn: null, lead: null,
    person3d: null, person2d: null, sitePic: null,
  });
  const routes: Record<string, unknown> = {
    "/api/beta/defect-queue": { checksReady: true, defects: [], checks: [] },
    "/api/beta/board": {
      today: "2026-12-26", mePersonId: null, settings: { design3dDays: 10, design2dDays: 12, amendmentDays: 3 }, people: [], events: [],
      projects: [project(7, "Skyline B31-09", "Mr Tango", "Skyline", "B31-09"), project(9, "Ava A-12-3", "Ms Lima", "Ava", "A-12-3")],
    },
  };
  const get = async (path: string): Promise<unknown> => {
    const hit = Object.entries(routes).find(([k]) => path.startsWith(k));
    if (!hit) throw new Error(`no mock for ${path}`);
    return hit[1];
  };
  return { ...actual, api: { ...actual.api, get } };
});
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ can: (perm: string) => perm !== "projects.write" || h.canWrite, pageAccess: () => "full" }) }));

import { RenovationBetaDefectQueue, reportableProjects } from "./RenovationBetaDefectQueue";

window.matchMedia = ((query: string) => ({
  matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
})) as unknown as typeof window.matchMedia;

function Where(): ReactElement {
  const loc = useLocation();
  return <p>At {loc.pathname}{loc.search}</p>;
}

function open(): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/renovation/defects"]}>
        <Routes>
          <Route path="/renovation/defects" element={<RenovationBetaDefectQueue />} />
          <Route path="/renovation/projects/:id" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => { cleanup(); h.canWrite = true; });

describe("Report a problem from the Defects queue", () => {
  it("asks which project, then opens its Defects tab with the report form", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /Report a problem/ }));
    const dialog = await screen.findByRole("dialog", { name: "Report a problem" });
    expect(within(dialog).getByText("Which project is it on?")).toBeTruthy();
    fireEvent.change(within(dialog).getByPlaceholderText("Project, customer, building or unit"), { target: { value: "ava lima" } });
    const list = await within(dialog).findByRole("list", { name: "Projects" });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(list).getByRole("button", { name: /Ava A-12-3/ }));
    expect(await screen.findByText("At /renovation/projects/9?tab=defects&report=1")).toBeTruthy();
  });

  it("is not offered to someone who may not write to projects", async () => {
    h.canWrite = false;
    open();
    expect(await screen.findByRole("heading", { name: "Defects" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Report a problem/ })).toBeNull();
  });

  it("finds a project by every word typed, newest first", () => {
    const p = (id: number, name: string, customerName: string | null) => ({ id, name, customerName, code: null, building: null, unitNo: null });
    const all = [p(3, "Skyline B31-09", "Mr Tango"), p(8, "Ava A-12-3", "Ms Lima"), p(5, "Ava C-1", "Mr Tango")];
    expect(reportableProjects(all, "").map((x) => x.id)).toEqual([8, 5, 3]);
    expect(reportableProjects(all, "ava tan").map((x) => x.id)).toEqual([5]);
    expect(reportableProjects(all, "nothing")).toEqual([]);
  });
});
