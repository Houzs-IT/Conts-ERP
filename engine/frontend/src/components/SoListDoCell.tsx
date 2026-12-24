export const DO_CELL_MAX = 3;

const chip =
  "rounded bg-primary-soft px-1.5 py-0.5 font-docno text-[11px] font-semibold text-primary-ink";
const overflowChip =
  "rounded border border-border-subtle bg-surface-dim px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary";

export function SoListDoCell({ doNos }: { doNos?: string[] | null }) {
  const all = (doNos ?? []).filter(Boolean);
  if (all.length === 0) return <span className="text-[12px] text-ink-muted">—</span>;
  const shown = all.slice(0, DO_CELL_MAX);
  const hidden = all.length - shown.length;
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((n) => (
        <span key={n} title={`Delivery Order ${n} — goods on this sales order shipped on it.`} className={chip}>
          {n}
        </span>
      ))}
      {hidden > 0 && (
        <span title={`All delivery orders on this sales order: ${all.join(", ")}`} className={overflowChip}>
          {`+${hidden}`}
        </span>
      )}
    </div>
  );
}

export default SoListDoCell;
