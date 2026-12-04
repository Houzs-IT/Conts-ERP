import Icon from '../Icon';
import { cx } from '../../lib/design-tokens';
import { plural } from '../../lib/format';
import { areaKeysOf, countGrants, resolveRoleLevels } from '../../lib/roleGrid';
import type { AccessChart, Department, Position } from '../../lib/types';
import { SideBadge } from './CompanyBadges';
import {
  FIELD_APP_NOTE, LIST_ROW, NO_POSITION_LABEL, SELECTED_ROW, SIDE_OPTIONS, TAG, hasPeopleWithoutPosition, isFieldKind, headCountWithoutPosition, isSameRole, type RoleTarget,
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

interface DepartmentRolesProps {
  chart: AccessChart;
  department: Department;
  selectedRole: RoleTarget | null;
  onOpen: (target: RoleTarget) => void;
}

const byName = (a: string, b: string): number => a.localeCompare(b, 'en', { sensitivity: 'base' });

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

function DepartmentRoles({ chart, department, selectedRole, onOpen }: DepartmentRolesProps) {
  if (department.kind === 'management') {
    return <RoleRow name="Management" department={department} isLocked isSelected={false} people={department.headCount} summary="Full on everything. Cannot be changed." onOpen={() => undefined} />;
  }
  const isField = isFieldKind(department.kind);
  const positions = [...department.positions].sort((a, b) => byName(a.name, b.name));
  const positionsShown: (Position | null)[] = hasPeopleWithoutPosition(department) ? [null, ...positions] : positions;
  return (
    <>
      {positionsShown.map(position => {
        const target = { departmentId: department.id, positionId: position?.id ?? null };
        return (
          <RoleRow key={position?.id ?? 'no-position'} name={position?.name ?? NO_POSITION_LABEL} department={department} isLocked={isField}
            isSelected={isSameRole(selectedRole, target)}
            people={position ? position.headCount : headCountWithoutPosition(department)}
            summary={isField ? FIELD_APP_NOTE : summaryFor(chart, position, department)} onOpen={() => onOpen(target)} />
        );
      })}
    </>
  );
}

export default function RolesView({ chart, selectedRole, onOpen }: RolesViewProps) {
  const companyRank = (department: Department): number => SIDE_OPTIONS.findIndex(option => option.value === department.side);
  const departments = [...chart.departments].sort((a, b) => companyRank(a) - companyRank(b) || byName(a.name, b.name));

  if (departments.length === 0) {
    return <div className="p-5 text-copy text-muted-ink">No departments yet. Add one under Setup.</div>;
  }
  return (
    <>
      {departments.map(department => (
        <DepartmentRoles key={department.id} chart={chart} department={department} selectedRole={selectedRole} onOpen={onOpen} />
      ))}
    </>
  );
}
