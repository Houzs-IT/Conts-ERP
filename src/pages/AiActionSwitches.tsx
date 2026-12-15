import { useState } from 'react';
import { Switch } from '../components/Switch';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { api, errorMessage } from '../lib/api';
import { Empty, Section, type ActionSwitch, type ActionsState } from './AiConnectorSection';
import { MAIN_SWITCH, TurnAllSwitches } from './TurnAllSwitches';

/** What the single-switch route takes for each key (functions/api/ai-connector/admin/settings.ts). */
function singleBody(key: string, enabled: boolean): Record<string, unknown> {
  if (key === MAIN_SWITCH) return { actionsEnabled: enabled };
  if (key === 'mcp.write.high') return { writeHigh: true, enabled };
  if (key.startsWith('mcp.write.')) return { writeModule: key.slice('mcp.write.'.length), enabled };
  return { action: key.slice('mcp.action.'.length), enabled };
}

function ModuleRow({ row, isMainOn, disabled, onSet }: { row: ActionSwitch; isMainOn: boolean; disabled: boolean; onSet: (key: string, enabled: boolean) => void }) {
  return (
    <li className="flex items-start justify-between gap-3 py-3 border-0 border-t border-solid border-line first:border-t-0">
      <div className="min-w-0 flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2 text-copy font-medium text-ink">
          {row.name}
          {row.isHighRisk && <StatusBadge tone="danger" size="sm" strong label="High risk" />}
        </div>
        {row.changes && <p className="m-0 text-meta text-muted-ink">{row.changes}</p>}
        {row.needs && <p className="m-0 text-meta text-muted-ink">Needs permission: {row.needs}</p>}
        {!isMainOn && <p className="m-0 text-meta text-muted-ink">Works only while Allow AI actions is on.</p>}
      </div>
      <Switch label={row.name} checked={row.enabled} disabled={disabled} onChange={enabled => onSet(row.key, enabled)} />
    </li>
  );
}

/** Card 1 "Allow AI actions" (main switch, Turn all on / off, the daily limits) and card 2 "AI write actions" (one row
 *  per module, then High-risk actions). Every single switch is disabled while one is saving or Turn all runs. */
export function AiActionSwitches({ a, reload }: { a: ActionsState; reload: () => void }) {
  const toast = useToast();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [turningAll, setTurningAll] = useState(false);
  const setSwitch = async (key: string, enabled: boolean) => {
    setBusyKey(key);
    try { await api.post('/ai-connector/admin/settings', singleBody(key, enabled)); reload(); }
    catch (e) { toast({ tone: 'critical', title: 'Not saved', body: errorMessage(e) }); }
    finally { setBusyKey(null); }
  };
  const busy = busyKey !== null || turningAll;

  if (!a.ready) {
    return (
      <Section title="Allow AI actions">
        <Empty>Not available yet: its database update (migration 0380) has not been applied.</Empty>
      </Section>
    );
  }
  return (
    <>
      <Section title="Allow AI actions"
        sub={`The main switch. While it is off, the AI can only look things up. Off by default. Each change is shown to the person first (before and after) and needs their yes; one confirmation does one change, valid ${a.confirmMinutes} minutes. At most ${a.perDay} confirmed actions per person a day, ${a.perDayHigh} of them high-risk. Every action is in the lookups list and in the Audit trail as AI Connector.`}
        right={
          <div className="flex flex-wrap items-start justify-end gap-3">
            <Switch label="Allow AI actions" checked={a.enabled} disabled={busy} onChange={enabled => void setSwitch(MAIN_SWITCH, enabled)} />
            <TurnAllSwitches a={a} busy={busyKey !== null} onWorking={setTurningAll} reload={reload} />
          </div>
        } />
      <Section title="AI write actions" sub="One switch per module. Each action still needs the person's own permission, like the same button in the ERP.">
        {a.list.length === 0 ? <Empty>Not available yet: their database update (migration 0475) has not been applied.</Empty> : (
          <ul className="m-0 p-0 list-none">
            {a.list.map(row => <ModuleRow key={row.key} row={row} isMainOn={a.enabled} disabled={busy} onSet={(key, enabled) => void setSwitch(key, enabled)} />)}
          </ul>
        )}
      </Section>
    </>
  );
}
