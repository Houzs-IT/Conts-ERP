import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useDialog } from "../../hooks/useDialog";
import { useToast } from "../../hooks/useToast";
import { errorText } from "../projects/renovation/renovationModel";
import { simpleApi } from "../projects/renovation/simpleApi";
import { btnStyle } from "./BetaWsUi";
import { forgetLastProject, invalidateBeta } from "./renovationBetaBoardApi";

export function DeleteProjectButton({ project, onError }: {
  project: { id: number; code: string | null; name: string };
  onError: (text: string) => void;
}): ReactElement {
  const dialog = useDialog();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const label = project.code || project.name;

  async function remove(): Promise<void> {
    const ok = await dialog.confirm({
      title: `Delete ${label}?`,
      message: `${project.name} is deleted with its stages, checklist, notes and photos. This cannot be undone.`,
      confirmLabel: "Delete project",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await simpleApi.deleteProject(project.id);
    } catch (e) {
      setBusy(false);
      onError(errorText(e));
      return;
    }
    forgetLastProject();
    navigate("/renovation/projects", { replace: true });
    toast.success(`${label} deleted.`);
    void invalidateBeta(queryClient);
  }

  return (
    <button type="button" onClick={() => void remove()} disabled={busy} style={btnStyle("danger")}>
      <Trash2 size={16} aria-hidden="true" />
      {busy ? "Deleting…" : "Delete project"}
    </button>
  );
}
