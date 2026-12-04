import { useState } from 'react';
import { cx } from '../../lib/design-tokens';
import {
  TIER_LEVELS, bulkKeysOf, lowerBelow, raiseTo, resetToRole, tierState, type RoleLevels, type TierLevel, type TierState,
} from '../../lib/roleGrid';
import { RoleDifferenceMark } from './RoleDifferenceMark';
import { COMPANY_LABEL, SIDE_OPTIONS, categorySide } from './shared';
import { TIER_HINT, TIER_LABEL, TierBoxes } from './TierBoxes';

/** `ownGrant`: given one by one, so the group row's ticks leave it alone (owner statement close part 2b). */
export interface GridArea { key: string; label: string; ownGrant?: boolean }
export interface GridCategory { group: string; areas: GridArea[] }
export interface RoleCompany { key: string; label: string; categories: GridCategory[] }

export function groupByCompany(categories: GridCategory[]): RoleCompany[] {
  return SIDE_OPTIONS
    .map(option => ({
      key: option.value,
      label: option.value === 'both' ? 'Both companies' : option.label,
      categories: categories.filter(category => categorySide(category.group) === option.value),
    }))
    .filter(company => company.categories.length > 0);
}

export interface RoleGridProps {
  companies: RoleCompany[];
  levels: RoleLevels;
  savedLevels: RoleLevels;
  isLocked: boolean;
  onChange: (next: RoleLevels) => void;
  roleLevels?: RoleLevels;
}

const ROW = 'grid items-center px-5 grid-cols-[minmax(0,1fr)_repeat(3,64px)] max-md:px-4 max-md:grid-cols-[minmax(0,1fr)_repeat(3,46px)]';

const statesFor = (levels: RoleLevels, keys: string[]): Record<TierLevel, TierState> => ({
  view: tierState(levels, keys, 'view'),
  edit: tierState(levels, keys, 'edit'),
  full: tierState(levels, keys, 'full'),
});

const grantedCountOf = (levels: RoleLevels, category: GridCategory): number =>
  category.areas.filter(area => (levels[area.key] ?? 'none') !== 'none').length;

export default function RoleGrid({ companies, levels, savedLevels, isLocked, onChange, roleLevels }: RoleGridProps) {
  const allCategories = companies.flatMap(company => company.categories);
  const [pickedGroup, setPickedGroup] = useState<string | null>(null);
  const selectedCategory = allCategories.find(category => category.group === pickedGroup) ?? allCategories[0];

  const differenceFor = (label: string, keys: string[]) => roleLevels && (
    <RoleDifferenceMark label={label} areaKeys={keys} levels={levels} roleLevels={roleLevels} isLocked={isLocked}
      onReset={() => onChange(resetToRole(levels, roleLevels, keys))} />
  );

  const boxesFor = (label: string, keys: string[]) => (
    <TierBoxes
      states={statesFor(levels, keys)}
      label={label}
      isDisabled={isLocked}
      isChanged={keys.some(key => levels[key] !== savedLevels[key])}
      onRaise={tier => onChange(raiseTo(levels, keys, tier))}
      onLower={tier => onChange(lowerBelow(levels, keys, tier))}
    />
  );

  if (!selectedCategory) return null;
  const selectedGranted = grantedCountOf(levels, selectedCategory);

  return (
    <div>
      <div className="flex flex-col gap-2.5 px-5 py-3 max-md:px-4 bg-muted [border-bottom:1px_solid_var(--color-line)]">
        {companies.map(company => (
          <div key={company.key} className="flex items-start gap-3 min-w-0 max-md:flex-col max-md:gap-1.5">
            <span className={cx(COMPANY_LABEL, 'flex-none w-32 pt-2 text-muted-ink max-md:w-auto max-md:pt-0')}>{company.label}</span>
            <div role="group" aria-label={`${company.label} groups`} className="ds-choice min-w-0">
              {company.categories.map(category => {
                const granted = grantedCountOf(levels, category);
                const isSelected = category.group === selectedCategory.group;
                return (
                  <button key={category.group} type="button" aria-pressed={isSelected} onClick={() => setPickedGroup(category.group)}>
                    {category.group}
                    <span className="text-caption tabular-nums opacity-70">{granted}/{category.areas.length}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-baseline gap-2 px-5 pt-3.5 pb-2.5 max-md:px-4">
        <span className="text-copy font-semibold text-ink">{selectedCategory.group}</span>
        <span className="text-meta text-muted-ink">{selectedGranted} of {selectedCategory.areas.length} areas</span>
      </div>
      <div className={cx(ROW, 'py-2.5 bg-muted [border-bottom:1px_solid_var(--color-line)] [border-top:1px_solid_var(--color-line)] text-caption font-semibold text-ink')}>
        <div className="text-muted-ink">Area</div>
        {TIER_LEVELS.map(tier => <div key={tier} title={TIER_HINT[tier]} className="text-center">{TIER_LABEL[tier]}</div>)}
      </div>
      {selectedCategory.areas.length > 1 && (
        <div className={cx(ROW, 'min-h-[42px] [border-bottom:1px_solid_var(--color-line-soft)]')}>
          <div className="flex items-center gap-x-2 gap-y-1 flex-wrap min-w-0 text-copy font-medium">
            <span>All of {selectedCategory.group}</span>
            {differenceFor(`All of ${selectedCategory.group}`, bulkKeysOf(selectedCategory))}
          </div>
          {boxesFor(`All of ${selectedCategory.group}`, bulkKeysOf(selectedCategory))}
        </div>
      )}
      {selectedCategory.areas.map(area => (
        <div key={area.key} className={cx(ROW, 'min-h-[42px] [border-bottom:1px_solid_var(--color-line-soft)]')}>
          <div className="flex items-center gap-x-2 gap-y-1 flex-wrap min-w-0 text-copy">
            <span>{area.label}</span>
            {area.ownGrant && (
              <span title={`The All of ${selectedCategory.group} ticks do not change this. Tick it here to give it.`}
                className="rounded-full px-2 py-px text-caption font-medium text-muted-ink [border:1px_solid_var(--color-line)]">Set on its own</span>
            )}
            {differenceFor(area.label, [area.key])}
          </div>
          {boxesFor(area.label, [area.key])}
        </div>
      ))}
    </div>
  );
}
