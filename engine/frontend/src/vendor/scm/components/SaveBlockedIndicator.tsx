import type { SaveProblem } from '../lib/authed-fetch';

export function SaveBlockedIndicator({
  problems,
  onOpen,
}: {
  problems: readonly SaveProblem[];
  onOpen: () => void;
}) {
  const n = problems.length;
  if (n === 0) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Can't save — ${n} thing${n === 1 ? '' : 's'} to fix. Tap to see the list.`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        maxWidth: '100%',
        padding: '6px 12px',
        borderRadius: 999,
        border: '1px solid var(--red, #c0392b)',
        background: 'var(--red-bg, rgba(192, 57, 43, 0.1))',
        color: 'var(--red, #c0392b)',
        fontSize: 12.5,
        fontWeight: 600,
        lineHeight: 1.2,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      {`Can't save — ${n} to fix · tap to see`}
    </button>
  );
}
