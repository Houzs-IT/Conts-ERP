import type { BillExtraction, VendorMemory } from "../vendor/scm/lib/payment-voucher-queries";
import { upperFill } from "../vendor/scm/lib/ocr-fill";
import { fmtSen, fmtDate } from "../vendor/shared/format";
import type { ApFormLine, ApFormValues } from "../pages/scm-v2/ApInvoiceForm";

export type ReadBill = { extraction: BillExtraction; supplierMatch: { id: string; name: string } | null; memory: VendorMemory | null };

export function fillFromPapers(base: ApFormValues, read: ReadBill): { values: ApFormValues; note: string } {
  const ex = read.extraction;
  const printed = ex.lines.filter((l): l is { description: string | null; amountSen: number } => l.amountSen != null && l.amountSen > 0);
  const account = read.memory?.debitAccountCode ?? "";
  let lines: ApFormLine[] = base.lines;
  let how: string | null = null;
  if (printed.length > 0 && printed.length === base.lines.length) {
    lines = base.lines.map((l, i) => ({ ...l, description: upperFill(printed[i]!.description) ?? l.description }));
    how = "Descriptions from the bill; the request's amounts kept.";
  } else if (printed.length > 0) {
    const first = base.lines[0];
    lines = printed.map((p, i) => ({
      rid: i + 1, description: upperFill(p.description) ?? "", debitAccountCode: "", amountSen: p.amountSen,
      department: first?.department ?? "", projectId: first?.projectId ?? null, subDepartmentId: first?.subDepartmentId ?? null, unitId: first?.unitId ?? null,
      sourceRequestLineId: i === 0 ? first?.sourceRequestLineId ?? null : null,
    }));
    how = `The bill's ${printed.length} line(s) in place of the request's ${base.lines.length}: check each line's department, project and unit.`;
  }
  if (account) lines = lines.map((l) => (l.debitAccountCode ? l : { ...l, debitAccountCode: account }));
  const quote = ex.documentKind === "quotation" || ex.documentKind === "proforma";
  const values: ApFormValues = {
    ...base,
    provisional: base.provisional === true || quote,
    supplierId: base.supplierId || read.supplierMatch?.id || "",
    supplierRef: base.supplierRef || upperFill(ex.invoiceNumber) || "",
    invoiceDate: ex.invoiceDate || base.invoiceDate,
    dueDate: base.dueDate || ex.dueDate || "",
    lines,
  };
  const note = [
    "Read from the request's papers — check every figure before saving.",
    ex.invoiceNumber ? `Invoice ${upperFill(ex.invoiceNumber)}${ex.invoiceDate ? ` of ${fmtDate(ex.invoiceDate)}` : ""}.` : "No invoice number was readable.",
    quote ? "The paper reads as a quotation: ticked Quotation." : null,
    how,
    !base.supplierId && read.supplierMatch ? `Looks like supplier ${read.supplierMatch.name}.` : null,
    account ? `Account ${account} filled from your last ${read.memory?.payeeName ?? "same-vendor"} bill — check it.` : null,
    ex.totalSen != null && ex.totalSen !== lines.reduce((n, l) => n + (l.amountSen > 0 ? l.amountSen : 0), 0)
      ? `The bill's total is ${fmtSen(ex.totalSen)}, the lines here come to ${fmtSen(lines.reduce((n, l) => n + l.amountSen, 0))}.` : null,
  ].filter(Boolean).join(" ");
  return { values, note };
}
