import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { clearPrintResume, peekPrintResume, trackPrintAction } from "../../lib/chunkActionRecovery";
import { PrintPreviewModal } from "./PrintPreviewModal";
import { useNotify } from "../../vendor/scm/components/NotifyDialog";
import { TRANSFER_DOC } from "../../vendor/shared/transfer-vocabulary";
import type { PrintTarget } from "../../lib/printChain";
import type { PdfAction } from "../../vendor/scm/lib/pdf-common";
import { printPreviewRows } from "../../lib/printDocumentPdf";
import { SoListPrintPreview, type SoPdfRender } from "../../pages/scm-v2/soListPrintPreview";

export type PrintDocumentFn = (target: PrintTarget) => void;

const PrintChainContext = createContext<PrintDocumentFn | null>(null);

type Loaded = { header: Record<string, unknown>; items: unknown[]; payments?: unknown[]; pwpCodes?: unknown[] };

export function PrintChainProvider({ children }: { children: ReactNode }) {
  const notify = useNotify();
  const [target, setTarget] = useState<PrintTarget | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const read = useRef<{ target: PrintTarget; promise: Promise<Loaded> } | null>(null);

  const printDocument = useCallback<PrintDocumentFn>((t) => {
    setLoaded(null);
    setTarget(t);
    const promise = trackPrintAction(
      { kind: "chain", target: t },
      () => import("../../lib/printDocumentPdf").then((m) => m.fetchPrintBundle(t)),
      Date.now,
    );
    read.current = { target: t, promise };
    void promise.then(
      (bundle) => { if (read.current?.target === t) setLoaded(bundle); },
      (e: unknown) => {
        if (read.current?.target !== t) return;
        read.current = null;
        setTarget(null);
        void notify({
          title: "Could not load the document",
          body: e instanceof Error ? e.message : "Something went wrong.",
          tone: "error",
        });
      },
    );
  }, [notify]);

  const deliver = useCallback(async (action: PdfAction, render?: SoPdfRender) => {
    const cur = read.current;
    if (!cur) return;
    try {
      await trackPrintAction({ kind: "chain", target: cur.target }, async () => {
        const bundle = await cur.promise;
        if (render) return render(bundle, action);
        const { renderPrintBundle } = await import("../../lib/printDocumentPdf");
        await renderPrintBundle(cur.target, bundle, action);
      }, Date.now);
    } catch (e) {
      void notify({
        title: "PDF generation failed",
        body: e instanceof Error ? e.message : "Something went wrong.",
        tone: "error",
      });
    }
  }, [notify]);

  useEffect(() => {
    const resume = peekPrintResume(`${window.location.pathname}${window.location.search}`, Date.now());
    if (resume?.kind !== "chain") return;
    clearPrintResume();
    printDocument(resume.target);
  }, [printDocument]);

  const close = useCallback(() => { read.current = null; setTarget(null); setLoaded(null); }, []);
  const finish = useCallback(async (action: PdfAction, render?: SoPdfRender) => { await deliver(action, render); close(); }, [deliver, close]);
  const runSo = useCallback(
    (action: PdfAction, render: SoPdfRender) => (action === "preview" ? deliver(action, render) : finish(action, render)),
    [deliver, finish],
  );

  const rows = useMemo(() => {
    if (!target) return [];
    if (!loaded) return [{ value: "Loading document details…" }];
    return printPreviewRows(target, loaded.header);
  }, [target, loaded]);

  return (
    <PrintChainContext.Provider value={printDocument}>
      {children}
      {target?.doc === "so" ? (
        <SoListPrintPreview key={target.docNo} docNo={target.docNo} bundle={loaded} onClose={close} run={runSo} />
      ) : target && (
        <PrintPreviewModal
          open
          onClose={close}
          docTitle={TRANSFER_DOC[target.doc]}
          docNo={target.docNo}
          rows={rows}
          onViewPdf={() => deliver("preview")}
          onPrint={() => finish("print")}
          onDownload={() => finish("save")}
        />
      )}
    </PrintChainContext.Provider>
  );
}

export function usePrintDocument(): PrintDocumentFn {
  const fn = useContext(PrintChainContext);
  if (!fn) throw new Error("usePrintDocument must be used within <PrintChainProvider>");
  return fn;
}
