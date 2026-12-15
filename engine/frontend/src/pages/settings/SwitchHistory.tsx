import { useState } from "react";
import { useQuery } from "../../hooks/useQuery";
import { api } from "../../api/client";
import { Empty, SETTINGS_PATH, Section } from "./aiConnectorKit";

interface SwitchChange {
  id: string;
  at: string;
  by: string;
  key: string;
  name: string;
  before: boolean;
  after: boolean;
  note: string;
}
interface HistoryPage {
  page: number;
  pageSize: number;
  total: number;
  changes: SwitchChange[];
}

const onOff = (enabled: boolean) => (enabled ? "On" : "Off");
const when = (at: string) => {
  const d = new Date(at.includes("T") || at.includes("+") ? at : `${at.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" });
};
const TH = "px-4 py-2 text-left text-[11px] font-semibold text-ink-muted sm:px-5";
const TD = "px-4 py-2 align-top text-[12px] text-ink sm:px-5";

/* Conts: "Change history": who turned which AI action switch on or off, newest first, 25 a page (the switch rows of
   the audit trail, GET /api/settings/ai-connector/switch-history). `tick` reloads it after a change on the page. */
export function SwitchHistory({ tick }: { tick: number }) {
  const [page, setPage] = useState(1);
  const q = useQuery<HistoryPage>(`${SETTINGS_PATH}/switch-history`, () => api.get(`${SETTINGS_PATH}/switch-history?page=${page}`), [page, tick]);
  const history = q.data;
  const pageCount = history ? Math.max(1, Math.ceil(history.total / history.pageSize)) : 1;
  const button = "rounded-md border border-border px-3 py-1.5 text-[12px] disabled:opacity-50";
  return (
    <Section title="Change history" sub="Every AI action switch change, newest first: who, when, which switch, before and after.">
      {q.error && (
        <p role="alert" className="px-4 py-3 text-[12px] text-err sm:px-5">
          {q.error}
        </p>
      )}
      {!q.error && !history && <Empty>Loading…</Empty>}
      {history && history.changes.length === 0 && <Empty>No switch has been changed yet.</Empty>}
      {history && history.changes.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px]">
            <thead className="border-b border-border">
              <tr>
                <th className={TH}>When</th>
                <th className={TH}>Who</th>
                <th className={TH}>Switch</th>
                <th className={TH}>Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {history.changes.map((c) => (
                <tr key={c.id}>
                  <td className={`${TD} whitespace-nowrap text-ink-muted`}>{when(c.at)}</td>
                  <td className={TD}>{c.by}</td>
                  <td className={TD}>
                    {c.name}
                    {c.note && <span className="block text-[11px] text-ink-muted">{c.note}</span>}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {onOff(c.before)} → <span className={c.after ? "font-semibold text-ink" : "text-ink-muted"}>{onOff(c.after)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history && pageCount > 1 && (
        <div className="flex items-center justify-end gap-2 px-4 py-3 sm:px-5">
          <span className="text-[11px] text-ink-muted">
            Page {history.page} of {pageCount}
          </span>
          <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Newer
          </button>
          <button type="button" className={button} disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
            Older
          </button>
        </div>
      )}
    </Section>
  );
}
