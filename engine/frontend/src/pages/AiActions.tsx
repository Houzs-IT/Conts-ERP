import { useState } from "react";
import { Bot } from "lucide-react";
import { ListSkeleton } from "../components/Skeleton";
import { useQuery } from "../hooks/useQuery";
import { useToast } from "../hooks/useToast";
import { api } from "../api/client";

/* Conts: AI actions waiting for your approval (security review round 2, item A). An AI app connected to Dream Crafter ERP
   can only SEND a high-risk change here; it runs when the person who proposed it clicks Approve, signed in as themselves
   (backend src/conts/mcp/write-conts/approvals-route.ts). Every value is shown in full: nothing is cut. */

interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}
interface Waiting {
  id: string;
  action: string;
  actionId: string;
  route: string;
  target: string[];
  changes: FieldChange[];
  proposedVia: string;
  proposedAt: string;
  expiresAt: string;
  expired: boolean;
}

const PATH = "/api/ai-actions";
const when = (iso: string) => new Date(iso).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" });
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

export function AiActions() {
  const toast = useToast();
  const q = useQuery<{ items: Waiting[] }>(PATH, () => api.get(PATH));
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(id: string, decision: "approve" | "reject") {
    // One click at a time per item; the server also claims each change once, so a double click cannot run it twice.
    if (busy) return;
    setBusy(id);
    try {
      await api.post(`${PATH}/${encodeURIComponent(id)}/${decision}`);
      toast.success(decision === "approve" ? "Approved: the change was made." : "Rejected: nothing was changed.");
    } catch (e: unknown) {
      toast.error(e instanceof Error && e.message ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(null);
      q.reload();
    }
  }

  const items = q.data?.items ?? [];
  return (
    <main className="mx-auto max-w-4xl space-y-4 p-6">
      <h1 className="flex items-center gap-2 text-[16px] font-semibold text-ink">
        <Bot size={16} /> AI actions waiting for your approval
      </h1>
      <p className="text-[12px] text-ink-muted">
        High-risk changes an AI app proposed for you are never made from the chat. Check each one here and click Approve to make it as yourself,
        or Reject. Each waits 24 hours, then expires and never runs.
      </p>
      {q.loading && <ListSkeleton rows={3} />}
      {!q.loading && items.length === 0 && <p className="text-[12px] text-ink-muted">Nothing is waiting for you.</p>}
      {items.map((w) => (
        <section key={w.id} className="space-y-2 rounded-md border border-border bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-[13px] font-semibold text-ink">{w.action}</div>
            <div className="text-[11px] text-ink-muted">
              {w.expired ? "Expired" : `Expires ${when(w.expiresAt)}`}
            </div>
          </div>
          <div className="text-[11px] text-ink-muted">
            {w.target.length ? `On ${w.target.join(", ")}. ` : ""}Proposed via {w.proposedVia} on {when(w.proposedAt)}. ({w.route})
          </div>
          <table className="w-full table-fixed border-collapse text-[11px]">
            <thead>
              <tr className="text-left text-ink-muted">
                <th className="w-1/5 py-1">Field</th>
                <th className="w-2/5 py-1">Now</th>
                <th className="w-2/5 py-1">After</th>
              </tr>
            </thead>
            <tbody>
              {w.changes.map((c) => (
                <tr key={c.field} className="align-top border-t border-border">
                  <td className="py-1 pr-2 font-medium text-ink">{c.field}</td>
                  <td className="whitespace-pre-wrap break-words py-1 pr-2">{show(c.before)}</td>
                  <td className="whitespace-pre-wrap break-words py-1">{show(c.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!w.expired && (
            <div className="flex gap-2">
              <button type="button" disabled={busy !== null} onClick={() => void decide(w.id, "approve")} className="rounded-md bg-accent px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">
                Approve
              </button>
              <button type="button" disabled={busy !== null} onClick={() => void decide(w.id, "reject")} className="rounded-md border border-border px-3 py-1.5 text-[12px] disabled:opacity-50">
                Reject
              </button>
            </div>
          )}
        </section>
      ))}
    </main>
  );
}
