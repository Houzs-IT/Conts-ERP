import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useInRouterContext, useLocation, useSearchParams } from "react-router-dom";
import { Download, FileText, Printer } from "lucide-react";
import { Button } from "../Button";
import { ModalOverlay } from "./DocumentRelationshipMapModal";
import { useBranding } from "../../hooks/useBranding";
import { shortCompanyName } from "../../lib/branding";
import type { PdfAction } from "../../vendor/scm/lib/pdf-common";
import {
  clearPrintResume,
  peekPrintResume,
  registerUrlPrintOpener,
  trackPrintAction,
} from "../../lib/chunkActionRecovery";

export function usePrintPreview(deliver: (action: PdfAction) => void | Promise<void>) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const openPreview = useCallback(() => setOpen(true), []);
  const tracked = useCallback(
    (action: PdfAction) => trackPrintAction({ kind: "preview", open: openPreview }, () => deliver(action), Date.now),
    [deliver, openPreview],
  );
  const finishWith = useCallback(
    async (action: PdfAction) => {
      await tracked(action);
      setOpen(false);
    },
    [tracked],
  );
  return {
    open,
    openPreview,
    close,
    handlers: {
      onViewPdf: useCallback(() => tracked("preview"), [tracked]),
      onPrint: useCallback(() => finishWith("print"), [finishWith]),
      onDownload: useCallback(() => finishWith("save"), [finishWith]),
    },
  };
}

export function useOpenPrintPreviewFromUrl(open: () => void, ready: boolean) {
  const [params] = useSearchParams();
  const fired = useRef(false);
  const resumed =
    typeof window !== "undefined" &&
    peekPrintResume(`${window.location.pathname}${window.location.search}`, Date.now())?.kind === "preview";
  const wanted = params.get("print") === "1" || resumed;
  useEffect(() => registerUrlPrintOpener(open), [open]);
  useEffect(() => {
    if (fired.current || !wanted || !ready) return;
    fired.current = true;
    if (resumed) clearPrintResume();
    open();
  }, [wanted, resumed, ready, open]);
}

export type PrintPreviewRow = {
  label?: string;
  value: ReactNode;
};

type PrintAction = () => void | Promise<void>;

function ClosesOnLeave({ onLeave }: { onLeave: () => void }) {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    onLeave();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page changing is the trigger
  }, [pathname]);
  return null;
}

export function PrintPreviewModal({
  open,
  onClose,
  docTitle,
  docNo,
  companyName,
  rows,
  options,
  onViewPdf,
  viewLabel = "View full PDF",
  onPrint,
  onDownload,
}: {
  open: boolean;
  onClose: () => void;
  docTitle: string;
  docNo: string;
  companyName?: string;
  rows: PrintPreviewRow[];
  options?: ReactNode;
  onViewPdf?: PrintAction;
  viewLabel?: string;
  onPrint: PrintAction;
  onDownload?: PrintAction;
}) {
  const inRouter = useInRouterContext();
  const branding = useBranding();
  const [pending, setPending] = useState<"view" | "print" | "download" | null>(null);

  const run = (key: "view" | "print" | "download", fn: PrintAction) => async () => {
    if (pending) return;
    setPending(key);
    try {
      await fn();
    } finally {
      setPending(null);
    }
  };

  return (
    <>
    {open && inRouter && <ClosesOnLeave onLeave={onClose} />}
    <ModalOverlay
      open={open}
      onClose={onClose}
      title="Print preview"
      icon={<Printer size={16} />}
      footer={
        <>
          {onViewPdf && (
            <Button
              variant="ghost"
              icon={<FileText size={14} />}
              className="disabled:opacity-50"
              disabled={pending !== null}
              onClick={run("view", onViewPdf)}
            >
              {pending === "view" ? "Preparing…" : viewLabel}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant={onDownload ? "secondary" : "primary"}
              icon={<Printer size={14} />}
              disabled={pending !== null}
              onClick={run("print", onPrint)}
            >
              {pending === "print" ? "Preparing…" : "Print now"}
            </Button>
            {onDownload && (
              <Button
                variant="primary"
                icon={<Download size={14} />}
                disabled={pending !== null}
                onClick={run("download", onDownload)}
              >
                {pending === "download" ? "Preparing…" : "Download PDF"}
              </Button>
            )}
          </div>
        </>
      }
    >
      {options && <div className="mb-3">{options}</div>}
      <div className="overflow-hidden rounded-xl border border-border-subtle">
        <div className="flex items-start justify-between gap-3 bg-sidebar px-5 py-4 text-sidebar-ink">
          <div>
            <div className="font-display text-[14px] font-bold uppercase tracking-wider text-white">
              {shortCompanyName(companyName ?? branding.companyName)}
            </div>
            <div className="mt-0.5 text-[10.5px] uppercase tracking-brand text-sidebar-ink-muted">
              {docTitle}
            </div>
          </div>
          <div className="text-right font-mono text-[13px] font-bold text-accent-bright">
            {docNo}
          </div>
        </div>
        <div className="min-h-[150px] space-y-2 px-5 py-4 text-[12.5px] leading-relaxed text-ink">
          {rows.map((row, i) => (
            <div key={i} className={row.label ? undefined : "text-ink-secondary"}>
              {row.label && (
                <span className="font-semibold text-ink-secondary">{row.label}: </span>
              )}
              {row.value}
            </div>
          ))}
        </div>
      </div>
    </ModalOverlay>
    </>
  );
}

export function PrintPreviewBatchModal({
  open,
  onClose,
  docTitle,
  docNos,
  onViewPdf,
  onPrint,
  onDownload,
}: {
  open: boolean;
  onClose: () => void;
  docTitle: string;
  docNos: string[];
  onViewPdf?: PrintAction;
  onPrint: PrintAction;
  onDownload: PrintAction;
}) {
  const shown = docNos.slice(0, 10);
  const rest = docNos.length - shown.length;
  return (
    <PrintPreviewModal
      open={open}
      onClose={onClose}
      docTitle={docTitle}
      docNo={`${docNos.length} document${docNos.length === 1 ? "" : "s"}`}
      rows={[
        { label: "Merged into", value: "one PDF file, each document on its own page" },
        {
          value: (
            <span className="font-mono">
              {shown.join(" · ")}
              {rest > 0 ? ` · +${rest} more` : ""}
            </span>
          ),
        },
      ]}
      onViewPdf={onViewPdf}
      onPrint={onPrint}
      onDownload={onDownload}
    />
  );
}
