// Settings > AI Connector: the one page layout every system shares (owner, 14 Dec 2026): the page's sections in order,
// Turn all on with the exact list it sends as `expected`, and the single switches disabled while it runs.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { apiGet, apiPatch, apiPost } = vi.hoisted(() => ({ apiGet: vi.fn(), apiPatch: vi.fn(), apiPost: vi.fn() }));
vi.mock("../../api/client", () => ({ api: { get: apiGet, patch: apiPatch, post: apiPost } }));
vi.mock("../../hooks/useToast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock("../../hooks/useQuery", async () => {
  const React = await import("react");
  return {
    useQuery: (_key: string, fn: () => Promise<unknown>) => {
      const [state, setState] = React.useState<{ data: unknown; loading: boolean }>({ data: null, loading: true });
      const load = React.useCallback(() => void fn().then((d) => setState({ data: d, loading: false })), [fn]);
      React.useEffect(() => {
        load();
      }, []);
      return { ...state, error: null, fetching: false, placeholder: false, reload: load };
    },
  };
});

import { AiConnectorTab } from "./AiConnectorTab";

// jsdom has <dialog> but not its modal methods.
HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  this.removeAttribute("open");
};

const row = (key: string, name: string, enabled: boolean, isHighRisk = false) => ({ key, label: name, name, changes: `${name} changes.`, needs: "projects.write", isHighRisk, enabled });
const ACTIONS = {
  enabled: false,
  confirmMinutes: 10,
  list: [row("mcp.write.renovation", "Renovation projects", true), row("mcp.write.sales", "Sales", false), row("mcp.write.high", "High-risk actions", false, true)],
};

function seed() {
  apiGet.mockImplementation(async (path: string) => {
    if (path === "/api/settings/ai-connector") return { actions: ACTIONS };
    if (path === "/api/ai-actions") return { items: [] };
    if (path === "/api/ai-actions/apps") return { items: [] };
    if (path.startsWith("/api/settings/ai-connector/switch-history")) {
      return { page: 1, pageSize: 25, total: 1, changes: [{ id: "1", at: "2026-12-14T02:00:00Z", by: "ZZTEST Admin", key: "mcp.write.sales", name: "Sales", before: false, after: true, note: "Turn all on" }] };
    }
    throw new Error(`unexpected GET ${path}`);
  });
}

afterEach(() => {
  cleanup();
  apiGet.mockReset();
  apiPatch.mockReset();
  apiPost.mockReset();
});

describe("AiConnectorTab", () => {
  it("renders its sections in order", async () => {
    seed();
    render(<AiConnectorTab />);
    await screen.findByText("Allow AI actions", { selector: "h2" });
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(["Allow AI actions", "AI write actions", "AI actions waiting for your approval", "Your connected AI apps", "Change history"]);
    expect(screen.getByText("Nothing is waiting for your approval.")).toBeTruthy();
    expect(screen.getByText("High risk")).toBeTruthy();
    expect(screen.getAllByText("Needs permission: projects.write")).toHaveLength(3);
    expect(screen.getAllByText("Works only while Allow AI actions is on.")).toHaveLength(3);
    await waitFor(() => expect(screen.getByText("ZZTEST Admin")).toBeTruthy());
  });

  it("Turn all on lists exactly the switches that are off, sends them as expected, and disables the single switches while it runs", async () => {
    seed();
    let finish: (v: unknown) => void = () => {};
    apiPost.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    render(<AiConnectorTab />);
    await screen.findByText("Allow AI actions", { selector: "h2" });
    fireEvent.click(screen.getByRole("button", { name: "Turn all on" }));
    expect(screen.getByText("Turn all AI actions on?")).toBeTruthy();
    const listed = screen.getByText("This turns on:").nextElementSibling?.textContent;
    expect(listed).toBe("Allow AI actionsSalesHigh-risk actions");
    const confirm = screen.getAllByRole("button", { name: "Turn all on", hidden: true }).at(-1)!;
    fireEvent.click(confirm);
    expect(apiPost).toHaveBeenCalledWith("/api/settings/ai-connector/all", { enabled: true, expected: ["mcp.write.enabled", "mcp.write.sales", "mcp.write.high"] });
    await waitFor(() => expect(screen.getAllByRole("switch").every((s) => (s as HTMLButtonElement).disabled)).toBe(true));
    finish({ changed: ["mcp.write.enabled", "mcp.write.sales", "mcp.write.high"] });
    await screen.findByText("Turned on: Allow AI actions, Sales, High-risk actions.");
  });
});
