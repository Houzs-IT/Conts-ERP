import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch }));
vi.mock("../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));

import { MobileConvertWizard } from "./MobileConvertWizard";

afterEach(cleanup);
beforeEach(() => { authedFetch.mockReset(); });

const wrap = (ui: React.ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};

const serveDoToSi = () => {
  authedFetch.mockImplementation(async (url: string) => {
    if (url.startsWith("/delivery-orders-mfg?page=")) {
      return {
        deliveryOrders: [
          { id: "do-1", do_number: "HC-DO-2608-001", status: "DELIVERED", debtor_name: "Walk-in" },
        ],
      };
    }
    if (url.startsWith("/sales-invoices/invoiceable-do-lines")) {
      return {
        lines: [{
          doItemId: "dl-1", doNumber: "HC-DO-2608-001", itemCode: "9028-1A(RHF)",
          description: "9028 SOFA", itemGroup: "sofa", variants: null,
          remaining: 1, unitPriceSen: 250_000, debtorName: "Walk-in",
        }],
      };
    }
    if (url.startsWith("/sales-invoices/from-dos")) return { invoiceNumber: "HC-SI-2608-001" };
    return {};
  });
};

const postedBody = (): Record<string, unknown> => {
  const call = authedFetch.mock.calls.find(
    (args: unknown[]) => typeof args[0] === "string" && args[0].startsWith("/sales-invoices/from-dos"),
  );
  expect(call, "the wizard never posted to /sales-invoices/from-dos").toBeTruthy();
  return JSON.parse(String((call![1] as { body?: unknown }).body));
};

describe("MobileConvertWizard — DO → SI drafts, never sends", () => {
  const createDraft = async () => {
    serveDoToSi();
    wrap(
      <MobileConvertWizard
        target="si"
        initialSourceId="do-1"
        onBack={() => {}}
        onCreated={() => {}}
      />,
    );
    const cta = await screen.findByText("Create Sales Invoice");
    await userEvent.click(cta);
    await waitFor(() => expect(postedBody()).toBeTruthy());
  };

  it("sends asDraft so the invoice lands DRAFT, not SENT", async () => {
    await createDraft();
    expect(postedBody().asDraft).toBe(true);
  });

  it("still sends the picked lines — drafting is the only thing that changed", async () => {
    await createDraft();
    expect(postedBody().picks).toEqual([{ doItemId: "dl-1", qty: 1 }]);
  });

  it("sends a real boolean, which is what the route tests for", async () => {
    await createDraft();
    expect(typeof postedBody().asDraft).toBe("boolean");
  });
});
