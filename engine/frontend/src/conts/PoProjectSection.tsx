// Conts only (not part of Houzs's code): the Project section of a saved purchase order (chew, 16 Dec 2026). A PO raised
// by hand names its project here, received or not; one whose lines come from a sales order or a production order keeps
// theirs (backend scm/routes/po-project.ts).
import { useEffect, useRef, useState } from "react";
import { Section } from "../components/DetailLayout";
import { Button } from "../components/Button";
import { RenovationDocBlock } from "../pages/scm-v2/RenovationDocInfo";
import { inputCls } from "../pages/renovation/shared";
import type { RenoDocInfo } from "../vendor/scm/lib/renovation-doc-print";
import { ProjectPicker } from "./Pickers";
import { usePoProject, useSavePoProject, withPoProject } from "./poProject";

const ACTION = "h-7 px-2.5 text-[12px] max-sm:h-9";

export function PoProjectSection({ poId, reno, mayChange, onSaved }: {
  poId: string;
  /** What the page read of the PO's project, sales orders and category; null when there was nothing to show. */
  reno: RenoDocInfo | null;
  mayChange: boolean;
  onSaved: () => void;
}) {
  const named = usePoProject(poId);
  const save = useSavePoProject(poId);
  const [choosing, setChoosing] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  /* Choosing opens the list at once: focus is what opens the picker. */
  useEffect(() => { if (choosing) field.current?.querySelector("input")?.focus(); }, [choosing]);

  if (!named.data) return reno ? <Section title="Project"><RenovationDocBlock data={reno} kind="po" /></Section> : null;
  const { project, from } = named.data;
  const change = (projectId: number | null) => save.mutate(projectId, { onSuccess: () => { setChoosing(false); onSaved(); } });
  const start = () => { save.reset(); setChoosing(true); };
  const action = !mayChange || from ? undefined
    : choosing ? <Button variant="ghost" className={ACTION} disabled={save.isPending} onClick={() => setChoosing(false)}>Cancel</Button>
      : <Button variant="secondary" className={ACTION} onClick={start}>{project ? "Change project" : "Choose project"}</Button>;
  return (
    <Section title="Project" actions={action}>
      {choosing ? (
        <div ref={field} className="max-w-[520px]">
          <ProjectPicker list="purchaseOrders" value={project?.id ?? null} onChange={change} disabled={save.isPending} inputClass={inputCls} placeholder="Choose a project" />
          {save.error
            ? <p role="alert" className="mt-1.5 text-[12px] text-err">{save.error.message}</p>
            : <p className="mt-1.5 text-[12px] text-ink-muted">{save.isPending ? "Saving…" : "Saved as soon as you choose. The PO's goods receipts move with it."}</p>}
        </div>
      ) : (
        <>
          <RenovationDocBlock data={withPoProject(reno, project)} kind="po" />
          {mayChange && from && <p className="mt-3 text-[12px] text-ink-muted">This project comes from the {from}.</p>}
        </>
      )}
    </Section>
  );
}
