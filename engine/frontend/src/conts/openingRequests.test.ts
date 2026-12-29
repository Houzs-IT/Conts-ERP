import { beforeEach, expect, it, vi } from "vitest";

const authedFetch = vi.hoisted(() => vi.fn(async (_path: string, _init?: unknown) => ({})));
vi.mock("../vendor/scm/lib/authed-fetch", async (original) => ({ ...(await original<object>()), authedFetch }));
const company = vi.hoisted(() => ({ active: null as number | null, everPicked: false }));
vi.mock("../lib/activeCompany", async (original) => ({
  ...(await original<object>()),
  getActiveCompanyId: () => company.active,
  hasStoredCompanySelection: () => company.everPicked,
}));

import { queryClient } from "../lib/queryClient";
import { soDetailQuery, soListQuery } from "../vendor/scm/lib/sales-order-queries";
import { rememberSoListOpening, startOpeningRequest } from "./openingRequests";

const asked = () => authedFetch.mock.calls.map(([path]) => path);

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  authedFetch.mockClear();
  company.active = null;
  company.everPicked = false;
});

it("asks for the opened order once, and the page finds that answer", async () => {
  startOpeningRequest("/scm/sales-orders/TC-SO-2611-051?tab=order");
  await queryClient.fetchQuery(soDetailQuery("TC-SO-2611-051"));
  expect(asked()).toEqual(["/mfg-sales-orders/TC-SO-2611-051"]);
});

it("asks for the list the way it was last opened, and the page finds that answer", async () => {
  rememberSoListOpening({ sort: "so_date:desc", pageSize: 100 });
  startOpeningRequest("/scm/sales-orders");
  await queryClient.fetchQuery(soListQuery({ page: 0, pageSize: 100, status: "all", q: "", sort: "so_date:desc", filters: [] }));
  expect(asked()).toEqual(["/mfg-sales-orders?sort=so_date%3Adesc&page=0&pageSize=100"]);
});

it.each(["/scm/sales-orders", "/scm/sales-orders?status=draft", "/scm/sales-orders/new", "/scm/sales-orders/a/print", "/scm/purchase-orders/PO1"])(
  "asks for nothing early on %s when it cannot know what the page wants",
  (path) => {
    startOpeningRequest(path);
    expect(asked()).toEqual([]);
  },
);

it("does not use a remembered opening that a column filter has replaced, or one that is not whole", () => {
  rememberSoListOpening({ pageSize: 50 });
  rememberSoListOpening(null);
  startOpeningRequest("/scm/sales-orders");
  localStorage.setItem("conts:so-list-opening", '{"pageSize":5000}');
  startOpeningRequest("/scm/sales-orders");
  expect(asked()).toEqual([]);
});

it("waits for the sign-in when the company is not known yet", () => {
  company.everPicked = true;
  startOpeningRequest("/scm/sales-orders/TC-SO-2611-051");
  expect(asked()).toEqual([]);
  company.active = 1;
  startOpeningRequest("/scm/sales-orders/TC-SO-2611-051");
  expect(asked()).toHaveLength(1);
});
