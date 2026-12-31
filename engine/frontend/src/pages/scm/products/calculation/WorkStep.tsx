import type { ReactElement } from 'react';
import type { WorkChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { ErrorText, HEADING_CLASS, HELP_CLASS, SELECT_CLASS, WARNING_CLASS } from './fields';

const HEADING_ID = 'calculation-work-heading';
const ERROR_ID = 'calculation-work-error';

export function WorkStep({ workSkuId, works, takenWorkIds, problem, onChange, onManageWorks }: {
  workSkuId: string | null;
  works: readonly WorkChoice[];
  takenWorkIds: readonly string[];
  problem?: string;
  onChange: (workSkuId: string) => void;
  onManageWorks: () => void;
}): ReactElement {
  const picked = works.find(({ id }) => id === workSkuId);
  return (
    <section aria-labelledby={HEADING_ID} className="flex min-w-0 flex-col gap-2">
      <h2 id={HEADING_ID} className={HEADING_CLASS}>1. Work</h2>
      <select
        id="calculation-work" className={`${SELECT_CLASS} w-full md:max-w-[360px]`} value={workSkuId ?? ''}
        aria-labelledby={HEADING_ID} aria-invalid={Boolean(problem)} aria-describedby={ERROR_ID} onChange={(event) => onChange(event.target.value)}
      >
        {workSkuId === null && <option value="">Pick the work</option>}
        {works.filter(({ id, isListed }) => isListed || id === workSkuId).map(({ id, name }) => (
          <option key={id} value={id} disabled={id !== workSkuId && takenWorkIds.includes(id)}>{name}</option>
        ))}
      </select>
      <ErrorText id={ERROR_ID}>{problem}</ErrorText>
      {picked && !picked.isListed && <p className={WARNING_CLASS}>{picked.name} is no longer an active in-house SKU. This formula is kept.</p>}
      <div className="flex flex-wrap items-center gap-x-3">
        <span className={HELP_CLASS}>In-house Works SKUs</span>
        <button type="button" className="min-h-9 text-[13px] font-semibold text-ink underline max-md:min-h-11" onClick={onManageWorks}>Manage list</button>
      </div>
    </section>
  );
}
