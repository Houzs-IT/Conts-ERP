// @vitest-environment jsdom
/* Complete on a production order (owner, 26 Dec 2026, plan decision 5): with no progress photo today a line says so, and
   Complete still goes ahead at once, with no question asked. Desktop and phone share this hook. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useProductionPress } from "./renovationProductionParts";

const h = vi.hoisted(() => ({
  complete: vi.fn(),
  toast: vi.fn(),
  files: [] as unknown[],
  list: vi.fn(),
}));

vi.mock("../../vendor/scm/lib/production-order-queries", () => ({
  useProductionMaterials: () => ({ data: [], isFetching: false, refetch: vi.fn() }),
  useMaterialStatus: () => ({ data: {}, isFetching: false, refetch: vi.fn() }),
  useStartProduction: () => ({ mutate: vi.fn(), isPending: false }),
  completeProductionOrder: h.complete,
  refreshAfterComplete: vi.fn(),
}));
vi.mock("../../components/doc-attachments/docAttachmentsApi", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  listDocFiles: h.list,
}));
vi.mock("../../hooks/useToast", () => ({ useToast: () => ({ success: h.toast }) }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));

function Harness() {
  const p = useProductionPress({ id: "o1", po_number: "TC-PRO-2612-001", title: "Kitchen cabinet" }, () => {});
  return (
    <div>
      {p.photoNote && <span>{p.photoNote}</span>}
      <button type="button" disabled={p.completing !== null} onClick={() => void p.complete()}>Complete</button>
    </div>
  );
}
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness /></QueryClientProvider>);
const photoAt = (at: string) => ({ id: at, name: "p.jpg", mime: "image/jpeg", kind: "image", size: 1, caption: "", source: "upload", by: "Ali", at, lineId: null, readOnly: false });

afterEach(cleanup);
beforeEach(() => {
  h.complete.mockReset().mockResolvedValue({ stoppedClocks: 0 });
  h.toast.mockReset();
  h.files = [];
  h.list.mockReset().mockImplementation(() => Promise.resolve({ files: h.files, lines: [] }));
});

describe("Complete with no photo today", () => {
  it("says so beside Complete, and Complete still completes on one press", async () => {
    mount();
    expect(await screen.findByText("No photo today yet")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Complete" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(h.complete).toHaveBeenCalledTimes(1));
    expect(h.complete.mock.calls[0]![0]).toBe("o1");
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith("TC-PRO-2612-001 complete. GR and DO are ready."));
  });

  it("says nothing once a photo was added today", async () => {
    h.files = [photoAt(new Date().toISOString())];
    mount();
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("No photo today yet")).toBeNull();
  });

  it("says nothing before the photos have answered", () => {
    h.list.mockImplementation(() => new Promise(() => {}));
    mount();
    expect(screen.queryByText("No photo today yet")).toBeNull();
  });
});
