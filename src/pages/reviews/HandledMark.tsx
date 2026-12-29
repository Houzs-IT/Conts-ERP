import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { useToast } from '../../components/Toast';
import { api, errorMessage } from '../../lib/api';
import { date as fmtDate } from '../../lib/format';
import type { Review } from './ReviewCard';

export function HandledMark({ reviewId, handled, canMark, onHandledChange }: {
  reviewId: string; handled: Review['handled']; canMark: boolean; onHandledChange: (handled: Review['handled']) => void;
}) {
  const toast = useToast();
  const [isSaving, setIsSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const shouldRefocus = useRef(false);
  useEffect(() => {
    if (isSaving || !shouldRefocus.current) return;
    shouldRefocus.current = false;
    if (document.activeElement === document.body) containerRef.current?.querySelector('button')?.focus();
  }, [isSaving]);

  async function mark(isHandled: boolean) {
    shouldRefocus.current = true;
    setIsSaving(true);
    try {
      const saved = await api.post<{ handled: Review['handled'] }>(`/reviews/${reviewId}/handled`, { isHandled });
      onHandledChange(saved.handled);
    } catch (saveError) {
      toast({ tone: 'critical', title: 'Handled mark not saved.', body: errorMessage(saveError, 'Try again in a moment.') });
    } finally { setIsSaving(false); }
  }

  if (!canMark && !handled) return null;
  return (
    <div ref={containerRef} className="flex flex-wrap items-center gap-3">
      {handled && <span className="text-meta text-muted-ink">Handled{handled.by ? ` by ${handled.by}` : ''} on {fmtDate(handled.at)}</span>}
      {canMark && <Button size="sm" variant={handled ? 'secondary' : 'brand'} loading={isSaving} onClick={() => void mark(!handled)}>{handled ? 'Undo' : 'Mark handled'}</Button>}
    </div>
  );
}
