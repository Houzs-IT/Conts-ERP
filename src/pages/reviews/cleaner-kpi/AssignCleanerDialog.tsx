import { useState } from 'react';
import { FormModal } from '../../../components/Modal';
import { cx } from '../../../lib/design-tokens';
import type { KpiReview, OfficeKpiPayload } from '../../../lib/cleanerKpi';

const MAX_CLEANERS_PER_REVIEW = 4;

export function AssignCleanerDialog({ review, cleanerOptions, isSaving, failure, onClose, onSave }: {
  review: KpiReview;
  cleanerOptions: OfficeKpiPayload['cleanerOptions'];
  isSaving: boolean;
  failure: string | null;
  onClose: () => void;
  onSave: (cleanerIds: string[]) => void;
}) {
  const [pickedIds, setPickedIds] = useState(() => review.cleaners.map(cleaner => cleaner.id));
  const offered = [...cleanerOptions, ...review.cleaners.filter(cleaner => !cleanerOptions.some(option => option.id === cleaner.id))];
  const toggle = (cleanerId: string, isPicked: boolean): void =>
    setPickedIds(isPicked ? [...pickedIds, cleanerId] : pickedIds.filter(pickedId => pickedId !== cleanerId));
  return (
    <FormModal title={review.cleaners.length ? 'Change cleaner' : 'Pick cleaner'}
      sub={`Unit ${review.unitNumber ?? 'not known'}. Pick 1 to ${MAX_CLEANERS_PER_REVIEW}. RM is split equally between them.`}
      submitLabel="Save cleaners" disabledReason="Pick at least one cleaner." canSubmit={pickedIds.length > 0 && pickedIds.length <= MAX_CLEANERS_PER_REVIEW}
      busy={isSaving} onClose={onClose} onSubmit={() => onSave(pickedIds)}>
      <fieldset className="m-0 p-0 border-0 flex flex-col gap-1.5 min-w-0">
        <legend className="p-0 mb-1.5 text-meta font-semibold text-muted-ink">Cleaners · {pickedIds.length} picked</legend>
        <div className="max-h-[320px] overflow-y-auto overscroll-contain rounded-control border border-solid border-line">
          {offered.length === 0 && <p className="m-0 p-3 text-copy text-muted-ink">No cleaners on the roster.</p>}
          {offered.map(cleaner => {
            const isPicked = pickedIds.includes(cleaner.id);
            return (
              <label key={cleaner.id} className={cx('min-h-11 flex items-center gap-2.5 px-3 py-2 cursor-pointer text-copy [&+&]:[border-top:1px_solid_var(--color-line-soft)]', isPicked && 'bg-gold-tint')}>
                <input type="checkbox" checked={isPicked} disabled={!isPicked && pickedIds.length >= MAX_CLEANERS_PER_REVIEW}
                  onChange={event => toggle(cleaner.id, event.target.checked)} className="w-4 h-4 m-0 flex-none" />
                <span className="flex-1 min-w-0 truncate font-medium text-ink">{cleaner.name}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {failure && <p role="alert" className="m-0 text-meta text-danger">{failure}</p>}
    </FormModal>
  );
}
