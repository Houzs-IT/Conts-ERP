/* Group + sub-category picker for one SKU. The sub-category list follows the
   group; changing the group clears a sub-category that does not belong to it.
   A legacy Houzs category (SOFA, ...) is shown as its group with its implied
   sub-category, and is only rewritten if the user picks something else.
   A hidden group or sub-category is offered only to the SKU that already has it. */
import type { CatalogGroup } from '../../../vendor/shared/renovation-catalog';
import { useRenovationCatalog } from '../../../vendor/scm/lib/renovation-catalog-queries';
import { MISSING_FIELD_STYLE } from '../../../lib/missingFields';
import styles from '../Products.module.css';

export function CatalogCategoryPicker({
  group,
  sub,
  onChange,
  idPrefix = 'cat',
  subMissing = false,
}: {
  group: CatalogGroup;
  sub: string | null;
  onChange: (next: { group: CatalogGroup; sub: string | null }) => void;
  idPrefix?: string;
  /** The form was sent with no sub-category (trade) picked: the picker is marked red. */
  subMissing?: boolean;
}) {
  const catalog = useRenovationCatalog();
  const subs = catalog.pickable(group, sub);
  return (
    <>
      <label className={styles.field} htmlFor={`${idPrefix}-group`}>
        <span className={styles.fieldLabel}>Group *</span>
        <select
          id={`${idPrefix}-group`}
          className={styles.fieldSelect}
          value={group}
          onChange={(e) => {
            const g = e.target.value as CatalogGroup;
            const keep = sub && catalog.pickable(g, sub).some((s) => s.code === sub) ? sub : null;
            onChange({ group: g, sub: keep });
          }}
        >
          {catalog.allGroups.filter((g) => g.active !== false || g.code === group).map((g) => (
            <option key={g.code} value={g.code}>{g.label}</option>
          ))}
        </select>
      </label>
      <label className={styles.field} htmlFor={`${idPrefix}-sub`}>
        <span className={styles.fieldLabel}>{group === 'WORKS' ? 'Trade *' : subs.length > 0 ? 'Sub-category *' : 'Sub-category'}</span>
        <select
          id={`${idPrefix}-sub`}
          className={styles.fieldSelect}
          aria-invalid={subMissing ? true : undefined}
          style={subMissing ? MISSING_FIELD_STYLE : undefined}
          value={sub ?? ''}
          onChange={(e) => onChange({ group, sub: e.target.value || null })}
        >
          <option value="">Choose…</option>
          {subs.map((s) => (
            <option key={s.code} value={s.code}>{s.label}</option>
          ))}
        </select>
      </label>
    </>
  );
}
