import { useEffect, useMemo, useRef } from 'react';
import { navFor, subTabsFor, workspaceOf, type BadgeKey } from '../lib/navigation';
import { readWs } from './Sidebar';
import { useSession } from '../lib/session';
import { useNavCounts } from '../lib/navBadges';
import { count as countLabel } from '../lib/format';
import { opensInPlace } from '../lib/linkClick';
import { revealInRow } from '../lib/revealInRow';
import { Select } from './NativeSelect';

export default function SubNav({ path, navigate, phone }: { path: string; navigate: (p: string) => void; phone: boolean }) {
  const { user } = useSession();
  const groups = useMemo(() => (user ? navFor(user.role, false, user.access) : []), [user]);
  const side = workspaceOf(path) ?? readWs();
  const sideGroups = groups.filter(group => group.workspace === side);
  const found = subTabsFor(sideGroups.length ? sideGroups : groups, path, phone);
  const counts = useNavCounts(path);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = bar.current, tab = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (row && tab) revealInRow(row, tab);
  }, [found?.current]);
  if (!found) return null;
  const n = (b?: BadgeKey) => (b ? Number(counts?.[b] ?? 0) : 0);
  if (phone) {
    return (
      <div data-print-hide className="flex-none mb-3">
        <Select size="lg" label={`${found.item.label} sections`} value={found.current ?? ''}
          options={found.tabs.map(t => ({ value: t.key, label: n(t.badge) > 0 ? `${t.label} (${countLabel(n(t.badge))})` : t.label }))}
          onChange={picked => { const next = found.tabs.find(t => t.key === picked); if (next) navigate(next.path); }} />
      </div>
    );
  }
  return (
    <nav ref={bar} aria-label={`${found.item.label} sections`} data-print-hide
      className="ds-subnav flex-none max-md:-mx-4 max-md:px-4 -mb-1 md:-mb-2">
      {found.tabs.map(t => {
        const on = t.key === found.current;
        return (
          <a key={t.key} href={t.path} aria-current={on ? 'page' : undefined}
            onClick={e => { if (!opensInPlace(e)) return; e.preventDefault(); if (!on || path !== t.path) navigate(t.path); }}
            className="inline-flex items-center gap-1.5 min-h-11 md:min-h-0">
            {t.label}
            {n(t.badge) > 0 && (
              <span className="min-w-5 h-5 px-1.5 rounded-pill grid place-items-center text-[11px] font-semibold tabular-nums bg-gold-tint text-gold-ink">{countLabel(n(t.badge))}</span>
            )}
          </a>
        );
      })}
    </nav>
  );
}
