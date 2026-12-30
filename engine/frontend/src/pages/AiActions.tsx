import { useState } from "react";
import { Bot } from "lucide-react";
import { ListSkeleton } from "../components/Skeleton";
import { useQuery } from "../hooks/useQuery";
import { useToast } from "../hooks/useToast";
import { api } from "../api/client";
import { userErrorText } from "../lib/error-sentences";

/* Conts: AI actions waiting for your approval (security review round 2, item A). An AI app connected to Dream Crafter ERP
   can only SEND a high-risk change here; it runs when the person who proposed it clicks Approve, signed in as themselves
   (backend src/conts/mcp/write-conts/approvals-route.ts). Every value is shown in full: nothing is cut. */

interface FieldChange {
  field: string;
  label: string;
  beforeText: string;
  afterText: string;
}
interface Waiting {
  id: string;
  action: string;
  changes: FieldChange[];
  also?: string[];
  proposedVia: string;
  proposedAt: string;
  expiresAt: string;
  expired: boolean;
}

const PATH = "/api/ai-actions";
const when = (iso: string) => new Date(iso).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" });

/** The person's waiting changes and the Approve / Reject click (one at a time; the server claims each once too). */
function useApprovals() {
  const toast = useToast();
  const q = useQuery<{ items: Waiting[] }>(PATH, () => api.get(PATH));
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(id: string, decision: "approve" | "reject") {
    // One click at a time per item; the server also claims each change once, so a double click cannot run it twice.
    if (busy) return;
    setBusy(id);
    try {
      await api.post(`${PATH}/${encodeURIComponent(id)}/${decision}`);
      toast.success(decision === "approve" ? "Approved: the change was made." : "Rejected, nothing was changed.");
    } catch (e: unknown) {
      toast.error(userErrorText(e, "Something went wrong. Please try again."));
    } finally {
      setBusy(null);
      q.reload();
    }
  }
  return { q, busy, decide, items: q.data?.items ?? [] };
}

function ApprovalCard({ w, busy, decide }: { w: Waiting; busy: string | null; decide: (id: string, decision: "approve" | "reject") => Promise<void> }) {
  return (
    <section className="space-y-2 rounded-md border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-[13px] font-semibold text-ink">{w.action}</div>
        <div className="text-[11px] text-ink-muted">
          {w.expired ? "Expired, nothing was changed" : `Expires ${when(w.expiresAt)}`}
        </div>
      </div>
      <div className="text-[11px] text-ink-muted">
        Proposed via {w.proposedVia} on {when(w.proposedAt)}.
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
              <td className="py-1 pr-2 font-medium text-ink">{c.label}</td>
              <td className="whitespace-pre-wrap break-words py-1 pr-2">{c.beforeText}</td>
              <td className="whitespace-pre-wrap break-words py-1">{c.afterText}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!w.expired && !!w.also?.length && (
        <ul className="list-disc pl-4 text-[11px] text-ink">
          {w.also.map((l) => <li key={l}>{l}</li>)}
        </ul>
      )}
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
  );
}

export function AiActions() {
  const { q, busy, decide, items } = useApprovals();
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
        <ApprovalCard key={w.id} w={w} busy={busy} decide={decide} />
      ))}
      <AiAppsSection />
    </main>
  );
}

/** Section 3 of Settings > AI Connector: the same list, always shown, in the page's card. */
export function AiApprovalsSection() {
  const { q, busy, decide, items } = useApprovals();
  const waiting = items.filter((w) => !w.expired).length;
  return (
    <section id="approvals" className="overflow-hidden rounded-md border border-border bg-surface shadow-stone">
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-[13px] font-semibold text-ink">AI actions waiting for your approval{waiting ? ` (${waiting})` : ""}</h2>
        <p className="mt-0.5 text-[11px] text-ink-muted">
          High-risk changes an AI app proposed for you are never made from the chat: click Approve to make one as yourself, or Reject. Each waits 24 hours, then
          expires and never runs.
        </p>
      </div>
      <div className="space-y-3 px-4 py-3 sm:px-5">
        {q.loading && <ListSkeleton rows={2} />}
        {!q.loading && items.length === 0 && <p className="text-[12px] text-ink-muted">Nothing is waiting for your approval.</p>}
        {items.map((w) => (
          <ApprovalCard key={w.id} w={w} busy={busy} decide={decide} />
        ))}
      </div>
    </section>
  );
}

interface ConnectedApp {
  id: string;
  app: string;
  connectedAt: string;
}

/** The person's own AI apps that are connected, each with Disconnect. */
export function AiAppsSection() {
  const toast = useToast();
  const q = useQuery<{ items: ConnectedApp[] }>(`${PATH}/apps`, () => api.get(`${PATH}/apps`));
  const [busy, setBusy] = useState<string | null>(null);
  async function disconnect(x: ConnectedApp) {
    setBusy(x.id);
    try {
      await api.post(`${PATH}/apps/${encodeURIComponent(x.id)}/disconnect`);
      toast.success(`${x.app} is disconnected.`);
      q.reload();
    } catch (e) {
      toast.error(userErrorText(e, "Could not disconnect. Try again."));
    } finally {
      setBusy(null);
    }
  }
  const items = q.data?.items ?? [];
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="text-[13px] font-semibold text-ink">Your connected AI apps</h2>
      {q.error && !q.data ? (
        <p role="alert" className="mt-2 text-[12px] text-err">{q.error}</p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-[12px] text-ink-muted">{q.loading ? "Loading..." : "No AI app is connected to your account here."}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border-subtle">
          {items.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-[12px] text-ink">
                {x.app}
                <span className="ml-2 text-ink-muted">connected {new Date(x.connectedAt).toLocaleDateString("en-MY")}</span>
              </span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void disconnect(x)}
                className="rounded-md border border-err/30 px-3 py-1.5 text-[12px] font-semibold text-err hover:bg-err/10 disabled:opacity-60 max-md:min-h-11"
              >
                {busy === x.id ? "Disconnecting..." : "Disconnect"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
