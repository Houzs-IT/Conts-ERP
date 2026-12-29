/* What the project list reads, in one place: the list itself and the early request sent while the sign-in is still being
   checked (conts/openingProjects.ts) must ask the same question under the same key, or it is asked twice. */
import type { UseQueryKey } from "../../hooks/useQuery";
import { simpleApi } from "../projects/renovation/simpleApi";
import { writeBoardCache } from "./boardCache";
import { boardApi, boardKey } from "./renovationBetaBoardApi";
import { fetchProjectSos } from "./renovationBetaSoColumns";

const kept = <T>(name: string, read: () => Promise<T>) => async (): Promise<T> => {
  const answer = await read();
  writeBoardCache(name, answer);
  return answer;
};

export const listBoardQuery = { key: boardKey() as UseQueryKey, read: kept("board", () => boardApi.board()) };
// Step and SLA come from the current project board, so both screens agree while they run side by side.
export const listStepsQuery = { key: ["renovation-beta", "step-sla"] as UseQueryKey, read: kept("step-sla", () => simpleApi.boardRows()) };
export const listOrdersQuery = { key: ["renovation-beta", "project-sos"] as UseQueryKey, read: () => fetchProjectSos() };

const ORDER_COLUMNS_KEY = "conts:project-list-order-columns";

/** Keeps whether the list last showed an order column on this browser, so the next opening knows to ask for the orders. */
export function rememberOrderColumns(shown: boolean): void {
  try {
    if (shown) localStorage.setItem(ORDER_COLUMNS_KEY, "1");
    else localStorage.removeItem(ORDER_COLUMNS_KEY);
  } catch { /* storage is off: the orders are asked for later, as before */ }
}

export function orderColumnsWereShown(): boolean {
  try { return localStorage.getItem(ORDER_COLUMNS_KEY) === "1"; } catch { return false; }
}
