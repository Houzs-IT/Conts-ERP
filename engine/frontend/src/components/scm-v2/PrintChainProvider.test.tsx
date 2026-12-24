import { describe, expect, test, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const fetchPrintBundle = vi.fn();
const renderPrintBundle = vi.fn();
vi.mock("../../lib/printDocumentPdf", async (orig) => ({
  ...(await orig<typeof import("../../lib/printDocumentPdf")>()),
  fetchPrintBundle: (...a: unknown[]) => fetchPrintBundle(...a),
  renderPrintBundle: (...a: unknown[]) => renderPrintBundle(...a),
}));

const generateSalesOrderPdf = vi.fn();
vi.mock("../../vendor/scm/lib/sales-order-pdf", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/sales-order-pdf")>()),
  generateSalesOrderPdf: (...a: unknown[]) => generateSalesOrderPdf(...a),
}));
vi.mock("../../lib/renovation/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/renovation/api")>()),
  useBrands: () => ({ data: { brands: [] } }),
  useContract: () => ({ data: undefined }),
}));

const notify = vi.fn();
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => notify }));
vi.mock("../../hooks/useBranding", () => ({ useBranding: () => ({ companyName: "Houzs Century" }) }));

import { PrintChainProvider, usePrintDocument } from "./PrintChainProvider";
import type { PrintTarget } from "../../lib/printChain";

const DO_TARGET: PrintTarget = { doc: "do", docNo: "HC-DO-2608-003", key: "do-uuid" };

function Harness({ target = DO_TARGET }: { target?: PrintTarget }) {
  const printDocument = usePrintDocument();
  return <button onClick={() => printDocument(target)}>trigger</button>;
}

const mount = (target?: PrintTarget) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PrintChainProvider>
        <Harness target={target} />
      </PrintChainProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  fetchPrintBundle.mockReset().mockResolvedValue({ header: { debtor_name: "A Customer" }, items: [] });
  renderPrintBundle.mockReset().mockResolvedValue(undefined);
  notify.mockReset();
});

describe("printing a chain document does not leave the page", () => {
  test("no navigation happens — the URL is untouched", async () => {
    const before = window.location.href;
    mount();
    await userEvent.click(screen.getByText("trigger"));
    await screen.findByText("Print preview");
    expect(window.location.href).toBe(before);
  });

  test("the dialog is headed by the document PICKED, not the row it came from", async () => {
    mount();
    await userEvent.click(screen.getByText("trigger"));
    expect(await screen.findByText("Delivery Order")).toBeTruthy();
    expect(screen.getByText("HC-DO-2608-003")).toBeTruthy();
  });

  test("the document is fetched at its own address, once", async () => {
    mount();
    await userEvent.click(screen.getByText("trigger"));
    await screen.findByText("Print preview");
    expect(fetchPrintBundle).toHaveBeenCalledTimes(1);
    expect(fetchPrintBundle).toHaveBeenCalledWith(DO_TARGET);
  });
});

describe("Print now renders the PDF", () => {
  test("clicking Print now hands the generator action 'print', not window.print()", async () => {
    const printSpy = vi.fn();
    vi.stubGlobal("print", printSpy);
    mount();
    await userEvent.click(screen.getByText("trigger"));
    await waitFor(() => expect(fetchPrintBundle).toHaveBeenCalled());
    await userEvent.click(await screen.findByText("Print now"));
    await waitFor(() => expect(renderPrintBundle).toHaveBeenCalled());
    expect(renderPrintBundle.mock.calls[0]![0]).toEqual(DO_TARGET);
    expect(renderPrintBundle.mock.calls[0]![2]).toBe("print");
    expect(printSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test("Download PDF asks for 'save' and View full PDF for 'preview'", async () => {
    mount();
    await userEvent.click(screen.getByText("trigger"));
    await userEvent.click(await screen.findByText("View full PDF"));
    await waitFor(() => expect(renderPrintBundle).toHaveBeenCalled());
    expect(renderPrintBundle.mock.calls.at(-1)![2]).toBe("preview");
    await userEvent.click(screen.getByText("Download PDF"));
    await waitFor(() => expect(renderPrintBundle.mock.calls.length).toBe(2));
    expect(renderPrintBundle.mock.calls.at(-1)![2]).toBe("save");
  });

  test("Print now clicked before the document has loaded still prints it", async () => {
    let release: (v: unknown) => void = () => {};
    fetchPrintBundle.mockReturnValue(new Promise((res) => { release = res; }));
    mount();
    await userEvent.click(screen.getByText("trigger"));
    await userEvent.click(await screen.findByText("Print now"));
    expect(renderPrintBundle).not.toHaveBeenCalled();
    release({ header: {}, items: [] });
    await waitFor(() => expect(renderPrintBundle).toHaveBeenCalledTimes(1));
    expect(renderPrintBundle.mock.calls[0]![2]).toBe("print");
  });
});

describe("a failure reaches the operator", () => {
  test("a document that cannot be loaded closes the dialog and says so", async () => {
    fetchPrintBundle.mockRejectedValue(new Error("Delivery order not found."));
    mount();
    await userEvent.click(screen.getByText("trigger"));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(notify.mock.calls[0]![0]).toMatchObject({ tone: "error", body: "Delivery order not found." });
    expect(screen.queryByText("Print preview")).toBeNull();
  });

  test("a generator that throws is reported rather than swallowed", async () => {
    renderPrintBundle.mockRejectedValue(new Error("jspdf blew up"));
    mount();
    await userEvent.click(screen.getByText("trigger"));
    await userEvent.click(await screen.findByText("Print now"));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(notify.mock.calls[0]![0]).toMatchObject({ tone: "error", body: "jspdf blew up" });
  });
});

describe("a Sales Order from a list prints as its own page does", () => {
  const SO: PrintTarget = { doc: "so", docNo: "TC-SO-2508-001", key: "TC-SO-2508-001" };

  beforeEach(() => {
    fetchPrintBundle.mockResolvedValue({
      header: { debtor_name: "MR PAUL", so_date: "2025-08-05", status: "RENO_CONFIRMED", local_total_sen: 10000, currency: "MYR" },
      items: [{ id: "l1", item_code: "A" }, { id: "l2", item_code: "B", cancelled: true }],
      payments: [],
    });
  });

  test("the card has the page's lines and the column ticks, not customer, date and status", async () => {
    mount(SO);
    await userEvent.click(screen.getByText("trigger"));
    expect(await screen.findByText("1 line")).toBeTruthy();
    expect(screen.getByText(/Order date/)).toBeTruthy();
    expect(screen.getByRole("group", { name: "Columns" })).toBeTruthy();
    expect(screen.queryByText("RENO_CONFIRMED")).toBeNull();
  });

  test("Print now draws the order with the SO generator and the picked columns, not the generic one", async () => {
    generateSalesOrderPdf.mockReset().mockResolvedValue(undefined);
    mount(SO);
    await userEvent.click(screen.getByText("trigger"));
    await screen.findByText("1 line");
    await userEvent.click(screen.getByRole("checkbox", { name: "Discount" }));
    await userEvent.click(screen.getByText("Print now"));
    await waitFor(() => expect(generateSalesOrderPdf).toHaveBeenCalledTimes(1));
    expect(generateSalesOrderPdf.mock.calls[0]![3]).toBe("print");
    expect(generateSalesOrderPdf.mock.calls[0]![5]).toMatchObject({ columns: { discount: false, amount: true } });
    expect(renderPrintBundle).not.toHaveBeenCalled();
  });
});

describe("the hook refuses to be used outside the provider", () => {
  test("it throws rather than silently doing nothing", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Harness />)).toThrow(/PrintChainProvider/);
    spy.mockRestore();
  });
});

describe("a print interrupted by a stale-build reload reopens on the next load", () => {
  const RESUME_KEY = "chunk-print-resume";
  const SO_TARGET: PrintTarget = { doc: "so", docNo: "HC-SO-012016", key: "HC-SO-012016" };
  const here = () => `${window.location.pathname}${window.location.search}`;

  beforeEach(() => {
    sessionStorage.clear();
  });

  test("reopens the stored document's preview and consumes the resume", async () => {
    sessionStorage.setItem(RESUME_KEY, JSON.stringify({ kind: "chain", path: here(), at: Date.now(), target: SO_TARGET }));
    mount();
    expect(await screen.findByText("HC-SO-012016")).toBeTruthy();
    expect(fetchPrintBundle).toHaveBeenCalledWith(SO_TARGET);
    expect(sessionStorage.getItem(RESUME_KEY)).toBeNull();
  });

  test("ignores a resume written for another page", async () => {
    sessionStorage.setItem(RESUME_KEY, JSON.stringify({ kind: "chain", path: "/elsewhere", at: Date.now(), target: SO_TARGET }));
    mount();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("Print preview")).toBeNull();
    expect(fetchPrintBundle).not.toHaveBeenCalled();
  });

  test("a print the operator starts is tracked, so a stale chunk during it can reload", async () => {
    const recovery = await import("../../lib/chunkActionRecovery");
    const reload = vi.fn();
    const dispose = recovery.installActionChunkRecovery({
      reload,
      probe: async () => "absent",
      now: () => Date.now(),
      get location() {
        return window.location;
      },
    });
    fetchPrintBundle.mockImplementation(() => {
      const event = new Event("vite:preloadError", { cancelable: true });
      (event as Event & { payload?: unknown }).payload = new Error(
        `Failed to fetch dynamically imported module: ${window.location.origin}/assets3/sales-order-pdf-C9QaiR37.js`,
      );
      window.dispatchEvent(event);
      return new Promise(() => {});
    });
    mount(SO_TARGET);
    await userEvent.click(screen.getByText("trigger"));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(JSON.parse(sessionStorage.getItem(RESUME_KEY) ?? "null")).toMatchObject({ kind: "chain", path: here(), target: SO_TARGET });
    dispose();
  });
});
