import { useState } from "react";
import { api } from "../api/client";
import { userErrorText } from "../lib/error-sentences";

const REASONS = [
  ["rude", "Rude or threatening"],
  ["sexual", "Sexual"],
  ["spam", "Not work related or spam"],
  ["other", "Something else"],
] as const;

const LINK = "min-h-[36px] text-[11px] text-ink-muted underline underline-offset-2 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

/** "Report message" and "Report this person" under a chat message someone else wrote. */
export function ReportMessage({ projectId, activityId }: { projectId: number; activityId: number }) {
  const [about, setAbout] = useState<"message" | "person" | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!about || !reason || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/api/projects/${projectId}/activity/${activityId}/report`, { about, reason, note });
      setDone(true);
    } catch (e) {
      setError(userErrorText(e, "The report could not be sent. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p role="status" className="text-[11px] text-ink-secondary">
        Thank you. Your report was sent to the management.
      </p>
    );
  }
  if (!about) {
    return (
      <div className="flex flex-wrap gap-x-3">
        <button type="button" className={LINK} onClick={() => setAbout("message")}>Report message</button>
        <button type="button" className={LINK} onClick={() => setAbout("person")}>Report this person</button>
      </div>
    );
  }
  return (
    <fieldset className="my-1 w-full max-w-[280px] rounded-md border border-border bg-surface p-2 text-left text-[12px] text-ink">
      <legend className="px-1 text-[11px] font-semibold">{about === "person" ? "Report this person" : "Report message"}</legend>
      {REASONS.map(([value, label]) => (
        <label key={value} className="flex min-h-[36px] items-center gap-2">
          <input type="radio" name={`report-${activityId}`} checked={reason === value} onChange={() => setReason(value)} />
          {label}
        </label>
      ))}
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        rows={2}
        aria-label="Note (optional)"
        placeholder="Note (optional)"
        className="w-full rounded-md border border-border bg-bg px-2 py-1 text-[12px]"
      />
      {error && <p role="alert" className="text-[11px] text-ink">{error}</p>}
      <div className="mt-1 flex gap-3">
        <button type="button" disabled={!reason || busy} onClick={() => void send()} className="min-h-[36px] rounded-md bg-primary px-3 text-[12px] font-semibold text-white disabled:opacity-50">
          Send report
        </button>
        <button type="button" className={LINK} onClick={() => setAbout(null)}>Cancel</button>
      </div>
    </fieldset>
  );
}
