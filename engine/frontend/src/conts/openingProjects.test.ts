import { beforeEach, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn(async (path: string) => (path.includes("board-rows") ? { data: [] } : { projects: [] })));
vi.mock("../api/client", async (original) => {
  const actual = await original<typeof import("../api/client")>();
  return { ...actual, api: { ...actual.api, get } };
});
const authedFetch = vi.hoisted(() => vi.fn(async (_path: string, _init?: unknown) => ({ salesOrders: [], next: null })));
vi.mock("../vendor/scm/lib/authed-fetch", async (original) => ({ ...(await original<object>()), authedFetch }));
const company = vi.hoisted(() => ({ active: null as number | null, everPicked: false }));
vi.mock("../lib/activeCompany", async (original) => ({
  ...(await original<object>()),
  getActiveCompanyId: () => company.active,
  hasStoredCompanySelection: () => company.everPicked,
}));

import { buildQueryKey } from "../hooks/useQuery";
import { queryClient } from "../lib/queryClient";
import { listBoardQuery, listOrdersQuery, listStepsQuery, rememberOrderColumns } from "../pages/renovation-beta/projectListQueries";
import { startOpeningProjects } from "./openingProjects";

const pageAsks = (query: { key: Parameters<typeof buildQueryKey>[0]; read: () => Promise<unknown> }) =>
  queryClient.fetchQuery({ queryKey: buildQueryKey(query.key), queryFn: query.read });

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  get.mockClear();
  authedFetch.mockClear();
  company.active = null;
  company.everPicked = false;
});

it("asks for the list and its steps once, and the page finds those answers", async () => {
  startOpeningProjects();
  await Promise.all([pageAsks(listBoardQuery), pageAsks(listStepsQuery)]);
  expect(get).toHaveBeenCalledTimes(2);
  expect(authedFetch).not.toHaveBeenCalled();
});

it("asks for the orders only on a browser whose list last showed an order column", async () => {
  rememberOrderColumns(true);
  startOpeningProjects();
  await pageAsks(listOrdersQuery);
  expect(authedFetch).toHaveBeenCalledTimes(1);

  queryClient.clear();
  rememberOrderColumns(false);
  startOpeningProjects();
  expect(authedFetch).toHaveBeenCalledTimes(1);
});

it("waits for the sign-in when the company is not known yet", () => {
  company.everPicked = true;
  startOpeningProjects();
  expect(get).not.toHaveBeenCalled();
});
