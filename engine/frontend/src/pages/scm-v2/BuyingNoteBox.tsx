import { useEffect, useState } from 'react';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';

/* The designer's buying note on one sales order line (YH, 23 Dec 2026; mig 0531): which colour, which sofa, which
   light. It saves on its own, apart from the order's Edit, because the designer writes it on a confirmed order. The
   server decides who may write it and locks it once a PO buys the line; its refusal is shown as it is. */
export function BuyingNoteBox({ docNo, itemId, note, needed, onSaved }: {
  docNo: string; itemId: string; note: string; needed: boolean; onSaved: () => void;
}) {
  const notify = useNotify();
  const [text, setText] = useState(note);
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(note), [note]);
  const save = async () => {
    setSaving(true);
    try {
      await authedFetch(`/renovation-so-info/${encodeURIComponent(docNo)}/lines/${encodeURIComponent(itemId)}/buying-note`, {
        method: 'PUT', body: JSON.stringify({ note: text }),
      });
      onSaved();
    } catch (e) {
      void notify({ title: 'Buying note not saved', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  };
  const missing = needed && note.trim() === '';
  return (
    <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', margin: 'var(--space-2) 0', fontSize: 'var(--fs-12)' }}>
      <label htmlFor={`buying-note-${itemId}`} style={{ whiteSpace: 'nowrap', color: 'var(--fg-muted)' }}>Buying note</label>
      <input
        id={`buying-note-${itemId}`}
        style={{ flex: 1, padding: '4px 8px', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', font: 'inherit' }}
        maxLength={500}
        placeholder="Designer: which colour, model or option to buy"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {text.trim() !== note.trim() && <button type="button" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save note'}</button>}
      {missing && (
        <span role="status" style={{ padding: '2px 8px', borderRadius: 'var(--radius-sm)', background: 'rgb(var(--eng-warning-bg))', color: 'rgb(var(--eng-warning-text))', whiteSpace: 'nowrap' }}>
          Designer has not confirmed
        </span>
      )}
    </div>
  );
}
