import type { Column } from "../../components/DataTable";

export type ApprovalCodeRow = { doc_no: string; approval_codes_summary?: string };

export const approvalCodeText = (r: ApprovalCodeRow): string => r.approval_codes_summary || "—";

export const approvalCodeColumn: Column<ApprovalCodeRow> = {
  key: "approval_codes",
  group: "Amounts",
  label: "Approval Code",
  width: "150px",
  defaultHidden: true,
  disableSort: true,
  getValue: (r) => r.approval_codes_summary ?? "",
  render: (r) => <span className="font-mono text-[12.5px] text-ink-secondary">{approvalCodeText(r)}</span>,
};
