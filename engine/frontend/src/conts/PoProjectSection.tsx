// Conts only (not part of Houzs's code): the Project section of a saved purchase order (chew, 16 Dec 2026). A PO raised
// by hand names its project here, received or not, and so does each of its lines; what comes from a sales order or a
// production order keeps that order's (backend scm/routes/po-project.ts).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { fmtMoneySen } from "@2990s/shared";
import { Section } from "../components/DetailLayout";
import { Button } from "../components/Button";
import { RenovationDocBlock } from "../pages/scm/RenovationDocInfo";
import { inputCls } from "../pages/renovation/shared";
import type { RenoDocInfo } from "../vendor/scm/lib/renovation-doc-print";
import { ProjectPicker } from "./Pickers";
import { fromOrder, poProjectName, projectShares, usePoProject, useSavePoProject, withPoProject } from "./poProject";
import { userErrorText } from "../lib/error-sentences";

const ACTION = "h-7 px-2.5 text-[12px] max-sm:h-9";

/** What the PO buys for each project. */
function Shares({ shares, currency }: { shares: ReturnType<typeof projectShares>; currency: string }) {
  return (
    <ul className="col-span-full divide-y divide-border" aria-label="Amount by project">
      {shares.map(({ project, lines, sen }) => (
        <li key={project?.id ?? "none"} className="flex items-baseline justify-between gap-4 py-2 text-[13.5px]">
          <span className="min-w-0">
            {project ? <Link to={`/projects/${project.id}`} className="font-semibold text-primary hover:underline">{poProjectName(project)}</Link> : <span className="text-ink-muted">No project</span>}
            <span className="text-[12px] text-ink-muted"> · {lines} {lines === 1 ? "line" : "lines"}</span>
          </span>
          <span className="shrink-0 font-money font-semibold text-ink">{fmtMoneySen(sen, currency)}</span>
        </li>
      ))}
    </ul>
  );
}

/** One row of the choices: what it is for on the left, its project on the right. */
function Choice({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-1.5 sm:grid-cols-2 sm:items-center sm:gap-4">
      <div className="min-w-0 text-[12.5px] text-ink">{name}</div>
      <div className="min-w-0 text-[12.5px] text-ink-secondary">{children}</div>
    </div>
  );
}

export function PoProjectSection({ poId, reno, nameOfLine, currency, mayChange, onSaved }: {
  poId: string;
  /** What the page read of the PO's project, sales orders and category; null when there was nothing to show. */
  reno: RenoDocInfo | null;
  /** How the page names a line. */
  nameOfLine: (itemId: string) => string;
  currency: string;
  mayChange: boolean;
  onSaved: () => void;
}) {
  const named = usePoProject(poId);
  const save = useSavePoProject(poId);
  const [choosing, setChoosing] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const { project = null, from = null, lines = [] } = named.data ?? {};
  const ownLines = lines.some((l) => l.from === "line");
  /* With one line the PO's project says it all, unless that line names its own. */
  const byLine = lines.some((l) => !fromOrder(l)) && (lines.length > 1 || ownLines);
  /* One thing to choose opens its list at once: focus is what opens the picker. */
  useEffect(() => { if (choosing && !byLine) field.current?.querySelector("input")?.focus(); }, [choosing, byLine]);

  if (!named.data) return reno ? <Section title="Project"><RenovationDocBlock data={reno} kind="po" /></Section> : null;
  const shares = projectShares(lines);
  const several = shares.length > 1;
  const change = (projectId: number | null, itemId?: string) => save.mutate({ projectId, itemId }, {
    onSuccess: () => {
      onSaved();
      /* Lines that name their own may still be for the old one: the choices stay open. */
      if (!itemId && !ownLines) setChoosing(false);
    },
  });
  const start = () => { save.reset(); setChoosing(true); };
  const action = !mayChange || (from && !byLine) ? undefined
    : choosing ? <Button variant="ghost" className={ACTION} disabled={save.isPending} onClick={() => setChoosing(false)}>{byLine ? "Done" : "Cancel"}</Button>
      : <Button variant="secondary" className={ACTION} onClick={start}>{project || shares.some((s) => s.project) ? "Change project" : "Choose project"}</Button>;
  const ofPo = from && project ? <>{poProjectName(project)}, from the {from}</>
    : <ProjectPicker list="purchaseOrders" ariaLabel="Project" value={project?.id ?? null} onChange={(id) => change(id)} disabled={save.isPending} inputClass={inputCls} placeholder="Choose a project" />;
  const saved = `Saved as soon as you choose. ${byLine ? "A line left empty is for the PO's project." : "The PO's goods receipts move with it."} Claims on this PO with no voucher yet move too.`;
  return (
    <Section title="Project" actions={action}>
      {choosing ? (
        <div ref={field} className={byLine ? "max-w-[760px]" : "max-w-[520px]"}>
          {byLine ? <Choice name={<strong>The PO</strong>}>{ofPo}</Choice> : ofPo}
          {byLine && lines.map((l, i) => (
            <Choice key={l.itemId} name={<>{i + 1}. {nameOfLine(l.itemId)} <span className="text-ink-muted">· {fmtMoneySen(l.sen, currency)}</span></>}>
              {fromOrder(l) ? <>{l.project && poProjectName(l.project)}, from the {l.from}</>
                : <ProjectPicker list="purchaseOrders" ariaLabel={`Project of line ${i + 1}`} value={l.from === "line" ? l.project?.id ?? null : null} onChange={(id) => change(id, l.itemId)} disabled={save.isPending} inputClass={inputCls} placeholder="Same as the PO" />}
            </Choice>
          ))}
          {save.error
            ? <p role="alert" className="mt-1.5 text-[12px] text-err">{userErrorText(save.error, "The project was not saved. Refresh to check, then try again.")}</p>
            : <p className="mt-1.5 text-[12px] text-ink-muted">{save.isPending ? "Saving…" : saved}</p>}
        </div>
      ) : (
        <>
          <RenovationDocBlock kind="po" data={withPoProject(reno, shares.length === 1 ? shares[0]!.project : project)} project={several ? <Shares shares={shares} currency={currency} /> : undefined} />
          {mayChange && from && !several && <p className="mt-3 text-[12px] text-ink-muted">This project comes from the {from}.</p>}
        </>
      )}
    </Section>
  );
}
