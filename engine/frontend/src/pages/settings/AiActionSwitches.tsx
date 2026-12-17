import { useState } from "react";
import { Badge } from "../../components/Badge";
import { useToast } from "../../hooks/useToast";
import { api } from "../../api/client";
import { Empty, MAIN_SWITCH, SETTINGS_PATH, Section, Switch, errorText, type ActionSwitch, type ActionsState } from "./aiConnectorKit";
import { TurnAllSwitches } from "./TurnAllSwitches";

function ModuleRow({ row, isMainOn, disabled, onSet }: { row: ActionSwitch; isMainOn: boolean; disabled: boolean; onSet: (key: string, enabled: boolean) => void }) {
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-ink">
          {row.name}
          {row.isHighRisk && (
            <Badge tone="error" size="sm" caseless>
              High risk
            </Badge>
          )}
        </div>
        {row.changes && <p className="text-[12px] text-ink-muted">{row.changes}</p>}
        {row.needs && <p className="text-[11px] text-ink-muted">Needs permission: {row.needs}</p>}
        {!isMainOn && <p className="text-[11px] text-ink-muted">Works only while Allow AI actions is on.</p>}
      </div>
      <Switch label={row.name} checked={row.enabled} disabled={disabled} onChange={(enabled) => onSet(row.key, enabled)} />
    </li>
  );
}

/* Conts: card 1 "Allow AI actions" (main switch, Turn all on / off, the daily limits) and card 2 "AI write actions" (one
   row per module, then High-risk actions). Every single switch is disabled while one is saving or Turn all runs. */
export function AiActionSwitches({ a, reload }: { a: ActionsState; reload: () => void }) {
  const toast = useToast();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [turningAll, setTurningAll] = useState(false);
  const setSwitch = async (key: string, enabled: boolean) => {
    setBusyKey(key);
    try {
      await api.patch(SETTINGS_PATH, { [key]: enabled });
      reload();
    } catch (e: unknown) {
      toast.error(errorText(e));
    } finally {
      setBusyKey(null);
    }
  };
  const busy = busyKey !== null || turningAll;

  return (
    <>
      <Section
        title="Allow AI actions"
        sub={`The main switch. While it is off, the AI can only look things up. Off by default. Each change is shown to the person first (before and after) and needs their yes; one confirmation does one change, valid ${a.confirmMinutes} minutes. At most ${a.perDay} confirmed actions per person a day, ${a.perDayHigh} of them high-risk. Every action is in the lookups list and in the Audit trail as AI Connector.`}
        right={
          <div className="flex flex-wrap items-start justify-end gap-3">
            <Switch label="Allow AI actions" checked={a.enabled} disabled={busy} onChange={(enabled) => void setSwitch(MAIN_SWITCH, enabled)} />
            <TurnAllSwitches a={a} busy={busyKey !== null} onWorking={setTurningAll} reload={reload} />
          </div>
        }
      />
      <Section title="AI write actions" sub="One switch per module. Each action still needs the person's own permission, like the same button in Dream Crafter ERP.">
        {a.list.length === 0 ? (
          <Empty>No module is offered to the AI.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {a.list.map((row) => (
              <ModuleRow key={row.key} row={row} isMainOn={a.enabled} disabled={busy} onSet={(key, enabled) => void setSwitch(key, enabled)} />
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
