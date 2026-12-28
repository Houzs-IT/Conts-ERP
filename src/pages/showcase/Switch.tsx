import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Icon from '../../components/Icon';

export interface Curtain { from: string; to: string; sub: string }

export function useSwitch(target: string, curtain: Curtain) {
  const navigate = useNavigate();
  const location = useLocation();
  const arrived = (location.state as { switched?: Curtain } | null)?.switched ?? null;
  const [rolled, setRolled] = useState(false);
  const [closing, setClosing] = useState<Curtain | null>(null);
  const [opening, setOpening] = useState<Curtain | null>(arrived);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    if (!arrived) return;
    const t = window.setTimeout(() => setOpening(null), 900);
    navigate(location.pathname + location.search, { replace: true, state: null });
    return () => window.clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => timers.current.forEach(t => window.clearTimeout(t)), []);

  const go = () => {
    if (rolled) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setRolled(true);
    timers.current.push(window.setTimeout(() => setClosing(curtain), reduced ? 0 : 460));
    timers.current.push(window.setTimeout(() => navigate(target, { replace: true, state: { switched: curtain } }), reduced ? 300 : 1220));
  };
  return { go, rolled, curtain: closing ? { c: closing, dir: 'in' as const } : opening ? { c: opening, dir: 'out' as const } : null };
}

export function useExit() {
  const navigate = useNavigate();
  return () => {
    if (window.parent !== window) { window.parent.postMessage('tc-exit', window.location.origin); return; }
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1); else navigate('/performance/showcase-control');
  };
}

export function SwitchButton({ current, next, rolled, onClick }: { current: string; next: string; rolled: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`sc-switch${rolled ? ' rolled' : ''}`} onClick={onClick} aria-label={`Switch to the ${next} view`}>
      <span className="sc-switch-icon" aria-hidden><Icon name="ArrowLeftRight" size="sm" /></span>
      <span className="sc-switch-label" style={{ color: 'var(--sc-muted)', fontWeight: 600 }}>Switch</span>
      <span className="sc-switch-roll" aria-hidden><span><span>{current}</span><span style={{ color: 'var(--color-gold-ink)' }}>{next}</span></span></span>
    </button>
  );
}

export function CurtainLayer({ curtain }: { curtain: { c: Curtain; dir: 'in' | 'out' } | null }) {
  if (!curtain) return null;
  return (
    <div className={`sc-curtain ${curtain.dir}`} role="status" aria-live="polite">
      <div className="sc-eyebrow" style={{ color: 'var(--color-gold)' }}>Switching view</div>
      <div className="sc-d56" style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
        <span style={{ color: 'var(--sc-dark-muted)' }}>{curtain.c.from}</span>
        <span className="sc-nudge"><Icon name="ArrowRight" size="lg" /></span>
        <span className="sc-curtain-to">{curtain.c.to}</span>
      </div>
      <div className="sc-curtain-sub">{curtain.c.sub}</div>
    </div>
  );
}
