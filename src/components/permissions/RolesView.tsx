import Icon from '../Icon';
import { cx } from '../../lib/design-tokens';
import { plural } from '../../lib/format';
import { areaKeysOf, countGrants, resolveRoleLevels } from '../../lib/roleGrid';
import type { AccessChart, Department, Position } from '../../lib/types';
import { SideBadge } from './CompanyBadges';
import {
  byName, LIST_ROW, NO_POSITION_LABEL, SELECTED_ROW, SIDE_OPTIONS, TAG, hasPeopleWithoutPosition, isFieldKind, headCountWithoutPosition, isSameRole, type RoleTarget,
} from './shared';

export interface RolesViewProps {
  chart: AccessChart;
  selectedRole: RoleTarget | null;
  onOpen: (target: RoleTarget) => void;
}

interface RoleRowProps {
  name: string;
  department: Department;
  isLocked: boolean;
  isSelected: boolean;
  people: number;
  summary: string;
  onOpen: () => void;
}

interface RoleEntry {
  name: string;
  department: Department;
  position: Position | null;
}

function summaryFor(chart: AccessChart, position: Position | null, department: Department): string {
  const areaKeys = areaKeysOf(chart.categories);
  const levels = resolveRoleLevels(chart.categories, chart.rules.department[department.id] ?? {}, position ? chart.rules.position[position.id] ?? {} : undefined);
  const { granted, full, available } = countGrants(levels, areaKeys);
  if (granted === 0) return 'No access yet';
  return `${granted} of ${available} areas${full > 0 ? ` · ${full} Full` : ''}`;
}

function RoleRow({ name, department, isLocked, isSelected, people, summary, onOpen }: RoleRowProps) {
  return (
    <button type="button" onClick={onOpen} disabled={isLocked} aria-current={isSelected || undefined}
      className={cx(LIST_ROW, 'pl-4', isSelected ? SELECTED_ROW : 'bg-card',
        isLocked ? 'cursor-default' : 'cursor-pointer hover:bg-muted')}>
      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
        <span className="flex items-center gap-2 flex-wrap text-copy font-medium">
          {name}
          {isLocked && <span className={TAG} style={{ color: 'var(--color-text-muted)', borderColor: 'var(--color-line)' }}>Locked</span>}
        </span>
        <span className="text-meta text-muted-ink">{department.name} · {plural(people, 'person', 'people')} · {summary}</span>
      </span>
      <span className="flex-none"><SideBadge side={department.side} /></span>
      {!isLocked && <span className="flex-none text-muted-ink lg:hidden"><Icon name="ChevronRight" size="sm" /></span>}
    </button>
  );
}

function roleEntriesOf(department: Department): RoleEntry[] {
  if (department.kind === 'management') return [{ name: 'Management', department, position: null }];
  const positionEntries = department.positions.map(position => ({ name: position.name, department, position }));
  return hasPeopleWithoutPosition(department) ? [{ name: NO_POSITION_LABEL, department, position: null }, ...positionEntries] : positionEntries;
}

export default function RolesView({ chart, selectedRole, onOpen }: RolesViewProps) {
  const companyRank = (department: Department): number => SIDE_OPTIONS.findIndex(option => option.value === department.side);
  const departments = chart.departments.filter(department => !isFieldKind(department.kind));
  const roleEntries = departments.flatMap(roleEntriesOf)
    .sort((a, b) => companyRank(a.department) - companyRank(b.department) || byName(a.name, b.name) || byName(a.department.name, b.department.name));

  if (departments.length === 0) {
    return <div className="p-5 text-copy text-muted-ink">No departments yet. Add one under Setup.</div>;
  }
  return (
    <>
      {roleEntries.map(({ name, department, position }) => {
        if (department.kind === 'management') {
          return <RoleRow key={department.id} name={name} department={department} isLocked isSelected={false} people={department.headCount} summary="Full on everything. Cannot be changed." onOpen={() => undefined} />;
        }
        const target = { departmentId: department.id, positionId: position?.id ?? null };
        return (
          <RoleRow key={`${department.id}:${position?.id ?? 'no-position'}`} name={name} department={department} isLocked={false}
            isSelected={isSameRole(selectedRole, target)}
            people={position ? position.headCount : headCountWithoutPosition(department)}
            summary={summaryFor(chart, position, department)} onOpen={() => onOpen(target)} />
        );
      })}
    </>
  );
}
