/* Experience walk W2-26: the Defects queue opened on a remembered search ("tile") and the Overdue tab, said "Nothing
   matches." and counted "All open · 0" before anything had answered. The tab counts now wait for the first answer, a
   failed read says so with one Retry, and an empty queue says the true reason: no open defects at all, a search that
   hides everything (named, with Clear search), or a tab with none in it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ answer: null as null | (() => Promise<unknown>) }));

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  const get = async (path: string): Promise<unknown> => {
    if (path.startsWith("/api/beta/defect-queue") && h.answer) return h.answer();
    throw new Error(`no mock for ${path}`);
  };
  return { ...actual, api: { ...actual.api, get } };
});
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ can: () => true, pageAccess: () => "full" }) }));

import { RenovationBetaDefectQueue, queueEmptyText } from "./RenovationBetaDefectQueue";

window.matchMedia = ((query: string) => ({
  matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
})) as unknown as typeof window.matchMedia;

function open(): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/renovation/defects"]}><RenovationBetaDefectQueue /></MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => { cleanup(); h.answer = null; window.localStorage.clear(); window.sessionStorage.clear(); });

describe("the Defects queue never shows a count or an empty sentence it has not been given", () => {
  it("while the first answer is on its way: the tabs carry no count and nothing says the queue is empty", async () => {
    h.answer = () => new Promise(() => undefined);
    open();
    expect(await screen.findByRole("button", { name: "All open" })).toBeTruthy();
    expect(screen.queryByText(/· 0/)).toBeNull();
    expect(screen.queryByText(/No open defects|Nothing matches|None in/)).toBeNull();
  });

  it("a failed read says so with one Retry, and no count", async () => {
    h.answer = async () => { throw new Error("The server did not answer."); };
    open();
    expect(await screen.findByText(/The defects could not be loaded/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    expect(screen.queryByText(/· 0/)).toBeNull();
    expect(screen.queryByText(/No open defects/)).toBeNull();
  });

  it("an answer with nothing open is counted and said plainly", async () => {
    h.answer = async () => ({ checksReady: true, defects: [], checks: [] });
    open();
    expect(await screen.findByText("No open defects. Everything reported has been closed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "All open · 0" })).toBeTruthy();
  });

  it("a search that hides every row is named, and Clear search brings the rows back", async () => {
    h.answer = async () => ({
      checksReady: true, checks: [],
      defects: [{ id: 1, projectId: 7, projectCode: "RN-7", projectName: "Skyline B31-09", customerName: "Mr Tango", location: "Kitchen",
        description: "Chipped tile", trade: null, dueDate: null, reportedAt: "2026-12-20T02:00:00Z", fixedAt: null, redoCount: 0,
        assigneeId: null, assigneeName: null, assigneePhone: null, photoKey: null }],
    });
    open();
    fireEvent.change(await screen.findByPlaceholderText("Project, area, who fixes it"), { target: { value: "grout" } });
    expect(await screen.findByText('Nothing matches "grout".')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("Chipped tile")).toBeTruthy();
  });
});

describe("queueEmptyText", () => {
  it("says the true reason for each empty queue", () => {
    expect(queueEmptyText({ defects: 0, checks: 0, search: "tile", tab: "overdue" })).toBe("No open defects. Everything reported has been closed.");
    expect(queueEmptyText({ defects: 0, checks: 1, search: "", tab: "overdue" })).toBe("No open defects.");
    expect(queueEmptyText({ defects: 3, checks: 0, search: "", tab: "overdue" })).toBe("None in Overdue right now.");
    expect(queueEmptyText({ defects: 3, checks: 0, search: " tile ", tab: "all" })).toBe('Nothing matches "tile".');
    expect(queueEmptyText({ defects: 3, checks: 0, search: "tile", tab: "to_fix" })).toBe('Nothing in To fix matches "tile".');
  });
});
