import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { radius } from '../theme';
import { useToast } from './Toast';
import { ConfirmDialog, type ConfirmSpec } from './ConfirmDialog';
import { DEMO_BG, setDemo } from './DemoMode';
import Icon from './Icon';

export default function DemoBand() {
  const toast = useToast();
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [busy, setBusy] = useState(false);
  const clear = async () => {
    setBusy(true);
    try {
      await api.del('/demo');
      window.location.reload();
    } catch (e) {
      setBusy(false); setConfirm(null);
      toast({ tone: 'critical', title: 'Demo data was not cleared.', body: errorMessage(e, 'Try again in a moment.') });
    }
  };
  const btn = { border: '1px solid rgba(255,255,255,0.45)', background: 'transparent', color: 'white', borderRadius: radius.control, padding: '3px 10px', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap' } as const;
  return (
    <div role="status" data-demo-band style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '6px 16px', background: DEMO_BG, color: 'white', fontSize: 12, fontWeight: 500, lineHeight: 1.4 }}>
      <Icon name="FlaskConical" size="sm" />
      <span style={{ flex: '1 1 220px', minWidth: 0 }}><b>Demo mode</b> · real data plus your demo changes. Use everything as normal: it all stays in demo and nothing reaches owners, guests or channels.</span>
      <span data-print-hide style={{ display: 'inline-flex', gap: 8 }}>
        <button type="button" style={btn} onClick={() => setConfirm({
          title: 'Clear all demo data?',
          body: 'Everything added in Demo mode goes, and every change made to a real record in Demo mode is undone. Real records are not touched.',
          confirmLabel: 'Clear demo', busyLabel: 'Clearing…', danger: true, onConfirm: () => void clear(),
        })}>Clear demo</button>
        <button type="button" style={btn} onClick={() => void setDemo(false)}>Turn off</button>
      </span>
      <ConfirmDialog spec={confirm} busy={busy} onClose={() => setConfirm(null)} />
    </div>
  );
}
