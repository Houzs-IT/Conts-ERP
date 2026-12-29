import { useId, useState } from 'react';
import { FormModal } from '../../../components/Modal';

const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 300;

export function LeaveOutDialog({ isSaving, failure, onClose, onSave }: {
  isSaving: boolean;
  failure: string | null;
  onClose: () => void;
  onSave: (leftOutReason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const reasonId = useId();
  return (
    <FormModal title="Leave out this review?" sub="It will not count for any cleaner. Put it back at any time before the month is approved."
      submitLabel="Leave out" disabledReason={`Write a reason of at least ${MIN_REASON_LENGTH} characters.`}
      canSubmit={reason.trim().length >= MIN_REASON_LENGTH} busy={isSaving} onClose={onClose} onSubmit={() => onSave(reason.trim())}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={reasonId} className="text-meta font-medium text-muted-ink">Reason (required)</label>
        <textarea id={reasonId} value={reason} onChange={event => setReason(event.target.value)} rows={3} maxLength={MAX_REASON_LENGTH}
          className="block w-full box-border text-ink bg-card border border-solid border-line rounded-control font-sans text-copy py-2.5 px-3 resize-y" />
      </div>
      {failure && <p role="alert" className="m-0 text-meta text-danger">{failure}</p>}
    </FormModal>
  );
}
