import { Fragment, useState, type ReactNode } from 'react';
import Icon from '../Icon';
import { screensLinesFor } from '../../lib/areaScreens';
import { cx } from '../../lib/design-tokens';
import { plural } from '../../lib/format';
import {
  TIER_LEVELS, bulkKeysOf, lowerBelow, raiseTo, resetToRole, tierState, withoutEdit, type RoleLevels, type TierLevel, type TierState,
} from '../../lib/roleGrid';
import { RoleDifferenceMark } from './RoleDifferenceMark';
import { COMPANY_LABEL, SIDE_OPTIONS, categorySide } from './shared';
import { TIER_HINT, TIER_LABEL, TierBoxes } from './TierBoxes';

/** `ownGrant`: given one by one, so the group row's ticks leave it alone (owner statement close part 2b). */
export interface GridArea { key: string; label: string; ownGrant?: boolean; noEdit?: boolean; tickAt?: TierLevel; under?: string }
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
  /** The group on show, when the page keeps it across a save (a saved person's boxes are drawn again). */
  pickedGroup?: string | null;
  onPickGroup?: (group: string) => void;
}

const ROW = 'grid items-center px-5 grid-cols-[minmax(0,1fr)_repeat(3,64px)] max-md:px-4 max-md:grid-cols-[minmax(0,1fr)_repeat(3,46px)]';

const statesFor = (levels: RoleLevels, keys: string[]): Record<TierLevel, TierState> => ({
  view: tierState(levels, keys, 'view'),
  edit: tierState(levels, keys, 'edit'),
  full: tierState(levels, keys, 'full'),
});

const SCREEN_LINES_SHOWN = 2;

function ScreensLines({ areaKey, areaLabel }: { areaKey: string; areaLabel: string }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const screensLines = screensLinesFor(areaKey, areaLabel);
  if (screensLines.length === 0) return null;
  const hiddenCount = screensLines.length - SCREEN_LINES_SHOWN;
  const linesShown = isExpanded || hiddenCount <= 0 ? screensLines : screensLines.slice(0, SCREEN_LINES_SHOWN);
  return (
    <span className="basis-full flex flex-col items-start gap-0.5 text-caption font-normal text-muted-ink leading-[1.4]">
      {linesShown.map(screensLine => <span key={screensLine}>{screensLine}</span>)}
      {hiddenCount > 0 && (
        <button type="button" onClick={() => setIsExpanded(!isExpanded)} aria-expanded={isExpanded}
          className="inline-flex items-center p-0 max-md:min-h-11 border-0 bg-transparent [font-family:inherit] text-caption font-medium text-ink underline underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-border-focus)]">
          {isExpanded ? 'Show less' : `+ ${plural(hiddenCount, 'more section')}`}
        </button>
      )}
    </span>
  );
}

const grantedCountOf = (levels: RoleLevels, category: GridCategory): number =>
  category.areas.filter(area => (levels[area.key] ?? 'none') !== 'none').length;

export default function RoleGrid({ companies, levels, savedLevels, isLocked, onChange, roleLevels, pickedGroup: keptGroup, onPickGroup }: RoleGridProps) {
  const allCategories = companies.flatMap(company => company.categories);
  const [ownGroup, setOwnGroup] = useState<string | null>(null);
  const pickedGroup = onPickGroup ? keptGroup ?? null : ownGroup;
  const setPickedGroup = onPickGroup ?? setOwnGroup;
  const [openActionKeys, setOpenActionKeys] = useState<ReadonlySet<string>>(new Set());
  const selectedCategory = allCategories.find(category => category.group === pickedGroup) ?? allCategories[0];

  const differenceFor = (label: string, keys: string[]) => roleLevels && (
    <RoleDifferenceMark label={label} areaKeys={keys} levels={levels} roleLevels={roleLevels} isLocked={isLocked}
      onReset={() => onChange(resetToRole(levels, roleLevels, keys))} />
  );

  const boxesFor = (label: string, areas: GridArea[], accentColor?: string) => {
    const keys = areas.map(area => area.key);
    const noEditKeys = areas.filter(area => area.noEdit).map(area => area.key);
    const editKeys = keys.filter(key => !noEditKeys.includes(key));
    const tickAt = areas.length === 1 ? areas[0].tickAt : undefined;
    if (tickAt) return (
      <TierBoxes
        states={statesFor(levels, keys)}
        label={label}
        hasEdit
        onlyTier={tickAt}
        accentColor={accentColor}
        isDisabled={isLocked}
        isChanged={keys.some(key => levels[key] !== savedLevels[key])}
        onRaise={() => onChange(raiseTo(levels, keys, tickAt))}
        onLower={() => onChange(lowerBelow(levels, keys, 'view'))}
      />
    );
    return (
      <TierBoxes
        states={{ ...statesFor(levels, keys), edit: tierState(levels, editKeys, 'edit') }}
        label={label}
        hasEdit={editKeys.length > 0}
        isDisabled={isLocked}
        isChanged={keys.some(key => levels[key] !== savedLevels[key])}
        onRaise={tier => onChange(withoutEdit(raiseTo(levels, keys, tier), noEditKeys))}
        onLower={tier => onChange(withoutEdit(lowerBelow(levels, keys, tier), noEditKeys))}
      />
    );
  };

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
          {boxesFor(`All of ${selectedCategory.group}`, selectedCategory.areas.filter(area => !area.ownGrant))}
        </div>
      )}
      {topLevelAreas(selectedCategory.areas).map(area => renderArea(area, 0))}
    </div>
  );

  function renderArea(area: GridArea, depth: number): ReactNode {
    const children = selectedCategory.areas.filter(child => child.under === area.key);
    const actions = children.filter(isAction);
    const isOpen = openActionKeys.has(area.key);
    const shownActions = actions.filter(action => isActionShown(levels, area, action));
    const toggle = shownActions.length > 0 && (
      <ActionsToggle isOpen={isOpen} onCount={shownActions.filter(action => levels[action.key] !== 'none').length} total={shownActions.length}
        onToggle={() => setOpenActionKeys(toggled(openActionKeys, area.key))} />
    );
    return (
      <Fragment key={area.key}>
        <div className={cx(ROW, 'min-h-[42px] [border-bottom:1px_solid_var(--color-line-soft)]')}>
          <div className="flex items-center gap-x-2 gap-y-1 flex-wrap min-w-0 text-copy" style={{ paddingLeft: depth * INDENT_PX }}>
            <span>{area.label}</span>
            {area.ownGrant && (
              <span title={`The All of ${selectedCategory.group} ticks do not change this. Tick it here to give it.`}
                className="rounded-full px-2 py-px text-caption font-medium text-muted-ink [border:1px_solid_var(--color-line)]">Set on its own</span>
            )}
            {differenceFor(area.label, [area.key])}
            <ScreensLines key={area.key} areaKey={area.key} areaLabel={area.label} />
            {toggle}
            <ClosedActionsNote actions={actions.filter(action => !shownActions.includes(action))} />
          </div>
          {boxesFor(area.label, [area])}
        </div>
        {isOpen && shownActions.length > 0 && (
          <div className="bg-muted [border-bottom:1px_solid_var(--color-line)]">
            <div className="px-5 pt-2.5 pb-0.5 max-md:px-4 text-caption font-semibold text-muted-ink">
              <span style={{ paddingLeft: (depth + 1) * INDENT_PX }}>Actions in {area.label}</span>
            </div>
            {shownActions.map(action => (
              <div key={action.key} className={cx(ROW, 'min-h-[38px]')}>
                <div className="flex items-center gap-x-2 gap-y-1 flex-wrap min-w-0 text-meta text-ink-2" style={{ paddingLeft: (depth + 1) * INDENT_PX }}>
                  <span>{action.label}</span>
                  {differenceFor(action.label, [action.key])}
                </div>
                {boxesFor(action.label, [action], ACTION_ACCENT)}
              </div>
            ))}
          </div>
        )}
        {children.filter(child => !isAction(child)).map(child => renderArea(child, depth + 1))}
      </Fragment>
    );
  }
}

const INDENT_PX = 20;
const ACTION_ACCENT = 'var(--color-ink)';

const isAction = (area: GridArea): boolean => !!area.ownGrant && !!area.tickAt && !!area.under;

function topLevelAreas(areas: GridArea[]): GridArea[] {
  const keys = new Set(areas.map(area => area.key));
  return areas.filter(area => !area.under || !keys.has(area.under));
}

const TIER_RANK: Record<string, number> = { none: 0, view: 1, edit: 2, full: 3 };

// A ticked action stays on view even when its area is lowered, so nobody holds a power the chart hides.
function isActionShown(levels: RoleLevels, area: GridArea, action: GridArea): boolean {
  const neededRank = TIER_RANK[action.tickAt ?? 'view'];
  return TIER_RANK[levels[area.key] ?? 'none'] >= neededRank || (levels[action.key] ?? 'none') !== 'none';
}

function toggled(keys: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(keys);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

function ActionsToggle({ isOpen, onCount, total, onToggle }: { isOpen: boolean; onCount: number; total: number; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={isOpen}
      className="basis-full inline-flex items-center gap-1 self-start p-0 max-md:min-h-11 border-0 bg-transparent [font-family:inherit] text-caption font-medium text-ink underline underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-border-focus)]">
      <span className={cx('grid transition-transform duration-150 motion-reduce:transition-none', !isOpen && '-rotate-90')}>
        <Icon name="ChevronDown" size="sm" />
      </span>
      {onCount} of {plural(total, 'action')} on
    </button>
  );
}

function ClosedActionsNote({ actions }: { actions: GridArea[] }) {
  const first = actions[0];
  if (!first) return null;
  return (
    <span className="basis-full text-caption text-muted-ink">
      {plural(actions.length, 'action')} {actions.length === 1 ? 'opens' : 'open'} at {TIER_LABEL[first.tickAt ?? 'view']}
    </span>
  );
}
