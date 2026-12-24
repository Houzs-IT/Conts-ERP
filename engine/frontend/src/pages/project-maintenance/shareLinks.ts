import { Ban, CalendarDays, Link2 } from "lucide-react";
import { api } from "../../api/client";
import type { MenuItem } from "../../components/RowActionsMenu";
import type { useDialog } from "../../hooks/useDialog";
import type { useToast } from "../../hooks/useToast";

export type ShareKind = "contractor" | "brand";
export type ExportScope = "month" | "year";
type Row = { id: number; name: string };
type ContractorRow = Row & { share_export_scope: ExportScope };
type Toast = ReturnType<typeof useToast>;
type Dialog = ReturnType<typeof useDialog>;

const ADMIN_PATH: Record<ShareKind, (id: number) => string> = {
  contractor: (id) => `/api/projects/contractors/${id}/share-link`,
  brand: (id) => `/api/brand-share/${id}/share-link`,
};
const PUBLIC_PREFIX: Record<ShareKind, string> = { contractor: "c", brand: "b" };

export async function copyShareLink(kind: ShareKind, row: Row, toast: Toast): Promise<void> {
  try {
    const res = await api.post<{ token: string }>(ADMIN_PATH[kind](row.id));
    const url = `${window.location.origin}/${PUBLIC_PREFIX[kind]}/${res.token}`;
    await navigator.clipboard.writeText(url);
    toast.success(`Share link for ${row.name} copied`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Could not create the share link.");
  }
}

export async function setShareExportScope(row: Row, scope: ExportScope, toast: Toast, reload: () => void): Promise<void> {
  try {
    await api.patch(`/api/projects/contractors/${row.id}`, { share_export_scope: scope });
    reload();
    toast.success(scope === "year" ? `${row.name}'s link now exports the whole year` : `${row.name}'s link now exports the month on screen`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Could not update the export setting.");
  }
}

export async function revokeShareLink(kind: ShareKind, row: Row, toast: Toast, dialog: Dialog): Promise<void> {
  if (
    !(await dialog.confirm({
      title: "Revoke share link",
      message: `Revoke ${row.name}'s calendar link? Anyone holding the old link loses access. Copy the link again to issue a new one.`,
      danger: true,
      confirmLabel: "Revoke",
    }))
  )
    return;
  try {
    await api.del(ADMIN_PATH[kind](row.id));
    toast.success("Share link revoked");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Could not revoke the share link.");
  }
}

export function shareLinkMenuItems(
  target: { kind: "contractor"; row: ContractorRow; reload: () => void } | { kind: "brand"; row: Row },
  toast: Toast,
  dialog: Dialog,
): MenuItem[] {
  const { kind, row } = target;
  const scope: MenuItem[] =
    target.kind === "contractor"
      ? [
          {
            type: "toggle",
            icon: CalendarDays,
            label: "Export whole year",
            active: target.row.share_export_scope === "year",
            onClick: () => void setShareExportScope(row, target.row.share_export_scope === "year" ? "month" : "year", toast, target.reload),
          },
        ]
      : [];
  return [
    ...scope,
    { type: "action", icon: Link2, label: "Copy share link", onClick: () => void copyShareLink(kind, row, toast) },
    { type: "action", icon: Ban, label: "Revoke share link", danger: true, onClick: () => void revokeShareLink(kind, row, toast, dialog) },
  ];
}
