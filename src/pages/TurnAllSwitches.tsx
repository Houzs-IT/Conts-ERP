import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { ApiFailure, api, errorMessage } from '../lib/api';
import type { ActionsState } from './AiConnectorSection';

export const MAIN_SWITCH = 'mcp.actionsEnabled';
const MAIN_LABEL = 'Allow AI actions';
const STALE = 'The switches changed since you opened this. Check the list again.';

/**
 * "Turn all on" / "Turn all off" (owner, 14 Dec 2026). One request flips the main switch and every switch below it;
 * the server writes all or none, and refuses (409) when the switches it would change are not exactly the ones this
 * dialog listed: the page reloads and the dialog opens again with the fresh list (functions/_lib/mcpSwitches.ts).
 */
export function TurnAllSwitches({ a, busy, onWorking, reload }: { a: ActionsState; busy: boolean; onWorking: (working: boolean) => void; reload: () => void }) {
  const reopenAfterReload = useRef(false);
  const [open, setOpen] = useState(false);
  const [turningOn, setTurningOn] = useState(true);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const switches = [{ key: MAIN_SWITCH, label: MAIN_LABEL, enabled: a.enabled }, ...a.list.map(x => ({ key: x.key, label: x.name, enabled: x.enabled }))];
  const labelOf = (key: string) => switches.find(x => x.key === key)?.label ?? key;
  const toChange = switches.filter(x => x.enabled !== turningOn);
  const allOn = switches.every(x => x.enabled);
  const allOff = switches.every(x => !x.enabled);

  useEffect(() => {
    if (!reopenAfterReload.current) return;
    reopenAfterReload.current = false;
    setOpen(true);
  }, [a]);

  const ask = (enabled: boolean) => { setTurningOn(enabled); setError(null); setOpen(true); };
  const confirmChoice = async () => {
    const expected = toChange.map(x => x.key);
    setOpen(false);
    setWorking(true); onWorking(true);
    setNotice(null); setError(null);
    try {
      const reply = await api.post<{ changed: string[] }>('/ai-connector/admin/settings/all', { enabled: turningOn, expected });
      setNotice(reply.changed.length ? `Turned ${turningOn ? 'on' : 'off'}: ${reply.changed.map(labelOf).join(', ')}.` : `Nothing changed: every switch was already ${turningOn ? 'on' : 'off'}.`);
      reload();
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 409) {
        reopenAfterReload.current = true;
        setError(STALE);
        reload();
      } else {
        setError(errorMessage(e));
      }
    } finally {
      setWorking(false); onWorking(false);
    }
  };

  return (
    <div className="flex max-w-full flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" disabled={busy || working || allOn} disabledReason={allOn ? 'Every switch is already on' : 'Saving'} loading={working && turningOn} onClick={() => ask(true)}>Turn all on</Button>
        <Button size="sm" disabled={busy || working || allOff} disabledReason={allOff ? 'Every switch is already off' : 'Saving'} loading={working && !turningOn} onClick={() => ask(false)}>Turn all off</Button>
      </div>
      {notice && <p role="status" className="m-0 text-meta text-muted-ink text-right">{notice}</p>}
      {/* STALE shows in the reopened dialog; if the reload failed the dialog stays shut, so it shows here instead. */}
      {error && !(error === STALE && open) && <p role="alert" className="m-0 text-meta text-danger text-right">{error}</p>}
      {open && (
        <Modal title={turningOn ? 'Turn all AI actions on?' : 'Turn all AI actions off?'} width={480} onClose={() => setOpen(false)}
          footer={<>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!toChange.length} disabledReason="Nothing to change" onClick={() => void confirmChoice()}>{turningOn ? 'Turn all on' : 'Turn all off'}</Button>
          </>}>
          <div className="flex flex-col gap-2 text-copy text-muted-ink max-h-[60dvh] overflow-auto">
            {error === STALE && <p role="alert" className="m-0 text-danger">{STALE}</p>}
            <p className="m-0">{turningOn ? 'This turns on:' : 'This turns off:'}</p>
            <ul className="m-0 pl-5 list-disc text-ink">
              {toChange.map(x => <li key={x.key}>{x.label}</li>)}
            </ul>
            <p className="m-0">{turningOn
              ? "High-risk actions still need Approve on this page. Every action still uses the person's own permissions, needs their yes, and counts toward the daily limits."
              : 'The AI can then only look things up.'}</p>
          </div>
        </Modal>
      )}
    </div>
  );
}
