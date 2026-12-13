import { useState } from "react";
import { Bot } from "lucide-react";
import { ListSkeleton } from "../../components/Skeleton";
import { useQuery } from "../../hooks/useQuery";
import { useToast } from "../../hooks/useToast";
import { api } from "../../api/client";

/* Conts: the Dream Crafter AI Connector's write switches (backend src/conts/mcp/write-conts/settings-route.ts). All
   default OFF: one per module, plus one for high-risk changes; a high-risk change needs both. Settings is already
   settings.manage only, the same permission the route checks. */

interface ModuleSwitch {
  module: string;
  key: string;
  label: string;
  on: boolean;
  normal: number;
  high: number;
  excluded: number;
}
interface AiConnectorSwitches {
  high: { key: string; label: string; on: boolean };
  modules: ModuleSwitch[];
  dailyLimits: { normal: number; high: number };
}

const PATH = "/api/settings/ai-connector";

export function AiConnectorTab() {
  const toast = useToast();
  const q = useQuery<AiConnectorSwitches>(PATH, () => api.get(PATH));
  const [saving, setSaving] = useState<string | null>(null);

  async function toggle(key: string, value: boolean) {
    setSaving(key);
    try {
      await api.patch<AiConnectorSwitches>(PATH, { [key]: value });
      q.reload();
    } catch (e: unknown) {
      toast.error(e instanceof Error && e.message ? e.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(null);
    }
  }

  const s = q.data;
  const row = (key: string, label: string, sub: string, on: boolean) => (
    <div key={key} className="flex items-start justify-between gap-3 rounded-md border border-border px-3 py-2">
      <div className="flex-1">
        <div className="text-[12px] font-semibold text-ink">{label}</div>
        <div className="text-[11px] text-ink-muted">{sub}</div>
      </div>
      <label className="mt-0.5 inline-flex cursor-pointer items-center gap-2 text-[11px]">
        <input type="checkbox" checked={on} disabled={saving === key} onChange={(e) => toggle(key, e.target.checked)} className="accent-accent" />
        <span className={on ? "text-synced" : "text-ink-muted"}>{on ? "On" : "Off"}</span>
      </label>
    </div>
  );

  return (
    <section className="relative overflow-hidden rounded-md border border-border bg-surface p-6 shadow-stone">
      <h2 className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-brand text-accent">
        <Bot size={12} /> AI write actions
      </h2>
      <p className="mb-4 text-[11px] text-ink-muted">
        Staff connected to Dream Crafter ERP from Claude or ChatGPT can propose a change; an ordinary change runs only after they confirm it
        in the chat, as themselves, with their own permissions. High-risk changes (money, deleting or cancelling, approving or posting,
        sending outside) are never made from the chat: the person approves each one themselves on the{" "}
        <a href="/ai-actions" className="text-accent underline">AI actions</a> page, and they need both their module and the high-risk switch.
        Accounts, sign-in, roles and bank details are never offered.
      </p>
      {q.loading && <ListSkeleton rows={4} />}
      {s && (
        <div className="space-y-2">
          {row(s.high.key, s.high.label, `At most ${s.dailyLimits.high} high-risk changes per person per day (${s.dailyLimits.normal} other changes).`, s.high.on)}
          {s.modules.map((m) =>
            row(m.key, m.label, `${m.normal} changes, ${m.high} high-risk${m.excluded ? `, ${m.excluded} never offered` : ""}`, m.on),
          )}
        </div>
      )}
    </section>
  );
}
