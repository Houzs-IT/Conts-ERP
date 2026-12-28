import { Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { lazyPage } from '../lib/lazyPage';
import { useScrollMemory } from '../lib/useScrollMemory';
import { useDevice } from '../lib/deviceClass';
import Sidebar, { LOOKS, readWs, sidebarLookKey, useDarkTheme } from './Sidebar';
import TopBar, { glassColourVars } from './TopBar';
import PageTabs from './PageTabs';
import { Logo } from './Logo';
import { RefreshLine } from './Loading';
import MobileTabBar, { TAB_BAR_HEIGHT } from './MobileTabBar';
import SubNav from './SubNav';
import { PagePrimaryScope } from './States';
import { color, dcGlass } from '../theme';
import { workspaceOf } from '../lib/navigation';
import { useSession } from '../lib/session';

const DemoBand = lazyPage(() => import('./DemoBand'));

const NAV_COLLAPSED_KEY = 'conts.shell.navCollapsed';

const DESK_BOTTOM_PADDING_PX = 40;
const PHONE_GAP_ABOVE_TAB_BAR_PX = 24;

function stickyBottomOffset(isFlush: boolean, isNarrow: boolean): string {
  if (isFlush) return '0px';
  return `-${isNarrow ? PHONE_GAP_ABOVE_TAB_BAR_PX : DESK_BOTTOM_PADDING_PX}px`;
}

function readNavOpen(defaultOpen: boolean): boolean {
  try {
    const v = localStorage.getItem(NAV_COLLAPSED_KEY);
    return v === null ? defaultOpen : v !== '1';
  } catch {
    return defaultOpen;
  }
}

function persistNavOpen(open: boolean) {
  try {
    localStorage.setItem(NAV_COLLAPSED_KEY, open ? '0' : '1');
  } catch {
    /* storage unavailable — the choice simply won't survive reload */
  }
}

export default function AppShell({
  path, navigate, children, action, flush,
}: { path: string; navigate: (p: string) => void; children: ReactNode; action?: { label: string; onClick: () => void };
  flush?: boolean }) {
  const device = useDevice();
  const { user } = useSession();
  const isNarrow = device.cls === 'phone';
  const [navOpen, setNavOpen] = useState(() => readNavOpen(device.cls !== 'tablet'));
  const toggleNav = () => setNavOpen(v => { const next = !v; persistNavOpen(next); return next; });

  const mainRef = useRef<HTMLElement>(null);
  useScrollMemory(mainRef, path);
  const dc = (workspaceOf(path) ?? readWs()) === 'supply';
  const dark = useDarkTheme();
  const dreamCrafterBackdrop = dc ? dcGlass[dark ? 'dark' : 'light'].page : undefined;
  const glassLook = LOOKS[sidebarLookKey(true, dark)];
  useEffect(() => {
    const root = document.documentElement;
    if (dc) root.dataset.side = 'dream-crafter';
    else delete root.dataset.side;
    return () => { delete root.dataset.side; };
  }, [dc]);

  return (
    <div data-print-root data-device={device.cls} data-fold={device.fold} style={{ flex: 1, minWidth: 0, height: '100dvh', display: 'flex', overflow: 'hidden' }}>
      {!isNarrow && <Sidebar path={path} navigate={navigate} open={navOpen} onToggle={toggleNav} />}

      <div data-print-root style={{ position: 'relative', flex: 1, minWidth: 0, height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: dreamCrafterBackdrop, backgroundAttachment: dreamCrafterBackdrop ? 'fixed' : undefined }}>
        <RefreshLine />
        {user?.demo?.on && <Suspense fallback={null}><DemoBand /></Suspense>}
        {isNarrow && (
          <div data-print-hide style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: 'calc(8px + env(safe-area-inset-top)) 16px 8px', ...(dc
            ? { ...glassLook.card, borderRadius: 0, border: 'none', borderBottom: `1px solid ${glassLook.rule}`, ...glassColourVars(glassLook) }
            : { background: color.card, borderBottom: `1px solid ${color.border}` }) }}>
            <Logo variant="mark" size="sm" brand={dc ? 'dreamCrafter' : 'theConts'} />
            <span aria-hidden style={{ flex: '1 1 auto' }} />
            <TopBar path={path} navigate={navigate} action={action} compact />
          </div>
        )}
        {!isNarrow && <TopBar path={path} navigate={navigate} action={action} dreamCrafter={dc} />}
        {!isNarrow && <PageTabs navigate={navigate} dreamCrafter={dc} />}
        <main ref={mainRef} data-app-main tabIndex={-1} className="app-main" style={{
          flex: 1, minHeight: 0, overflowY: flush ? 'hidden' : 'auto', overflowX: 'hidden', scrollbarGutter: flush ? 'auto' : undefined,
          padding: flush ? (isNarrow ? `0 0 calc(${TAB_BAR_HEIGHT}px + env(safe-area-inset-bottom))` : 0) : isNarrow ? `16px 16px calc(${TAB_BAR_HEIGHT + PHONE_GAP_ABOVE_TAB_BAR_PX}px + env(safe-area-inset-bottom))` : `24px 28px ${DESK_BOTTOM_PADDING_PX}px`,
          display: 'flex', flexDirection: 'column', gap: flush ? 0 : isNarrow ? 16 : 20,
          '--sticky-bottom-offset': stickyBottomOffset(flush ?? false, isNarrow),
        } as CSSProperties}>
          {!flush && <SubNav path={path} navigate={navigate} phone={isNarrow} />}
          <PagePrimaryScope path={path}>{children}</PagePrimaryScope>
        </main>
        {isNarrow && <MobileTabBar path={path} navigate={navigate} dreamCrafter={dc} />}
      </div>
    </div>
  );
}
