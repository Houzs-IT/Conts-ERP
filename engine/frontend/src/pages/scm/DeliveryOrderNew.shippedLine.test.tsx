/* A shipped delivery order's saved line keeps its product and spec: the form says so and never sends them, so a quantity
 * edit cannot move the goods into another stock bucket. Line edits go one after the other, each recounts the stock. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("../../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch,
}));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, permissions: ["*"] }, can: () => true, pageAccess: () => "full" }),
}));

import { DeliveryOrderNew } from "./DeliveryOrderNew";

afterEach(cleanup);

const SO = "HC-SO-011007";
const DOO = {
  id: "do-1", do_number: "HC-DO-2610-240", status: "LOADED", so_doc_no: SO,
  debtor_name: "MR CHOW", debtor_code: "", phone: "+6596515013", email: "",
  address1: "BLK 682 B JURONG WEST CENTRAL 1", address2: "", customer_state: "", city: "Jurong West",
  postcode: "642682", sales_location: "KL WAREHOUSE", do_date: "2026-10-17", driver_name: "",
  vehicle: "", expected_delivery_at: "2026-10-23", customer_delivery_date: "2026-10-23",
  note: "", salesperson_id: "", has_children: false,
};
const DO_ITEMS = [
  { id: "it-1", so_item_id: "lhf", item_code: "9058-1A(LHF)", item_group: "sofa", description: "Sofa", qty: 1 },
  { id: "it-2", so_item_id: "na", item_code: "9058-1NA", item_group: "sofa", description: "Sofa", qty: 1 },
];

let running = 0;
let most = 0;
beforeEach(() => {
  running = 0; most = 0;
  authedFetch.mockReset();
  authedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "PATCH" && url.includes("/items/")) {
      running += 1; most = Math.max(most, running);
      await new Promise((r) => { queueMicrotask(() => r(null)); });
      running -= 1;
      return { ok: true };
    }
    if (method === "GET" && url === "/delivery-orders-mfg/do-1") return { deliveryOrder: DOO, items: DO_ITEMS };
    if (url.startsWith("/staff/pickable")) return { staff: [] };
    if (url.startsWith("/localities")) return { localities: [] };
    return {};
  });
});

it("says the spec is locked, sends the quantity without the spec, one line at a time", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/scm/delivery-orders/new?edit=do-1"]}>
        <DeliveryOrderNew />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getAllByText(/has shipped, so its product and spec cannot change/)).toHaveLength(2));
  for (const box of screen.getAllByDisplayValue("1")) {
    await userEvent.clear(box);
    await userEvent.type(box, "2");
  }
  await userEvent.click(screen.getAllByRole("button", { name: "Save changes" })[0]);
  const patches = () => authedFetch.mock.calls.filter(([u, i]) => String(u).includes("/items/") && (i as RequestInit | undefined)?.method === "PATCH");
  await waitFor(() => expect(patches()).toHaveLength(2));
  for (const [, init] of patches()) {
    const body = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
    expect(body.qty).toBe(2);
    expect(Object.keys(body)).not.toEqual(expect.arrayContaining(["variants"]));
    expect("itemCode" in body || "itemGroup" in body).toBe(false);
  }
  expect(most).toBe(1);
});
