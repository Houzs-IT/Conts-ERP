/* Group and sub-category chips for the renovation SKU Master (spec 2026-10-09
   section 3). One row of the groups, and, once a group is picked, a row of
   its sub-categories. Same pill look as the Houzs category chips. */
import type { CatalogGroup } from '../../../vendor/shared/renovation-catalog';
import { useRenovationCatalog } from '../../../vendor/scm/lib/renovation-catalog-queries';
import { useVisibleSkuCategories } from '../../../vendor/scm/lib/mfg-products-queries';

/* Phone: one row that scrolls sideways, the cut-off chip at the edge showing there is more,
   instead of three wrapped rows pushing the list off the first screen. */
const rowClass = 'flex gap-1.5 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden sm:flex-wrap';

const chipClass = (active: boolean, small = false) =>
  [
    'shrink-0 whitespace-nowrap rounded-full border font-semibold tracking-wide transition-all duration-150 max-sm:min-h-11',
    small ? 'px-3 py-1 text-[12px]' : 'px-4 py-1.5 text-[13px]',
    active
      ? 'border-primary bg-primary text-white shadow-sm'
      : 'border-border bg-surface text-ink hover:border-primary/40 hover:bg-primary-soft hover:text-primary',
  ].join(' ');

export function CatalogChips({
  group,
  sub,
  onGroup,
  onSub,
}: {
  group: CatalogGroup | null;
  sub: string | null;
  onGroup: (g: CatalogGroup | null) => void;
  onSub: (s: string | null) => void;
}) {
  const catalog = useRenovationCatalog();
  /* A salesperson on one brand sees only the groups and sub-categories that hold SKUs offered to them. */
  const visible = useVisibleSkuCategories().data;
  const limit = visible?.limited ? visible : null;
  const subs = (group ? catalog.pickable(group, sub) : []).filter((s) => !limit || limit.subs.includes(s.code) || s.code === sub);
  const groups = catalog.groups.filter((g) => !limit || limit.groups.includes(g.code) || g.code === group);
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Category group" className={rowClass}>
        <button type="button" className={chipClass(group === null)} aria-pressed={group === null} onClick={() => { onGroup(null); onSub(null); }}>
          All
        </button>
        {groups.map((g) => (
          <button
            key={g.code}
            type="button"
            className={chipClass(group === g.code)}
            aria-pressed={group === g.code}
            onClick={() => { onGroup(g.code as CatalogGroup); onSub(null); }}
          >
            {g.label}
          </button>
        ))}
      </div>
      {group && (
        <div role="group" aria-label="Sub-category" className={`${rowClass} border-l-2 border-primary/30 pl-2`}>
          <button type="button" className={chipClass(sub === null, true)} aria-pressed={sub === null} onClick={() => onSub(null)}>
            All {catalog.allGroups.find((g) => g.code === group)?.label.toLowerCase()}
          </button>
          {subs.map((s) => (
            <button key={s.code} type="button" className={chipClass(sub === s.code, true)} aria-pressed={sub === s.code} onClick={() => onSub(s.code)}>
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
