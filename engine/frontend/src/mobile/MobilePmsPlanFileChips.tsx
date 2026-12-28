import type { ReactNode } from "react";
import { api } from "../api/client";

export type PlanChipFile = {
  id: number;
  file_name: string | null;
};

type NotifyFn = (o: { title: string; body?: ReactNode; tone?: "info" | "error" }) => Promise<void>;
type ConfirmFn = (o: {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}) => Promise<boolean>;

export function PlanFileChips({
  files,
  busy,
  setBusy,
  confirm,
  notify,
  reload,
}: {
  files: readonly PlanChipFile[];
  busy: boolean;
  setBusy: (b: boolean) => void;
  confirm?: ConfirmFn;
  notify: NotifyFn;
  reload: () => void;
}) {
  if (files.length === 0) return null;

  const removeFile = async (attId: number, name: string | null) => {
    if (confirm && !(await confirm({ title: `Remove ${name || "this file"}?`, confirmLabel: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.del(`/api/projects/checklist/attachments/${attId}`);
      reload();
    } catch (e) {
      await notify({ title: "Remove failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
      {files.map((a) => (
        <span
          key={a.id}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4, maxWidth: "100%",
            border: "1px solid var(--badge-plan-file-line, #e3e6e0)", borderRadius: 7, padding: "2px 4px 2px 6px",
            fontSize: 10, color: "var(--badge-plan-file-fg, #414539)", background: "var(--badge-plan-file-bg, #fbfcfa)",
          }}
        >
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 128 }}>
            {a.file_name || "file"}
          </span>
          <button
            className="tinybtn"
            disabled={busy}
            aria-label={`Remove ${a.file_name || "file"}`}
            title="Remove file"
            style={{ color: "var(--badge-plan-file-remove-fg, #a13a34)", padding: "1px 6px", fontWeight: 700 }}
            onClick={(e) => { e.stopPropagation(); void removeFile(a.id, a.file_name); }}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
}
