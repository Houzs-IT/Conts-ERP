import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { MAIN_SWITCH, SETTINGS_PATH, errorText, type ActionsState } from "./aiConnectorKit";

const MAIN_LABEL = "Allow AI actions";
const STALE = "The switches changed since you opened this. Check the list again.";

/* Conts: "Turn all on" / "Turn all off". One request flips the main switch and every switch below it; the backend
   writes all or none, and refuses (409) when the switches it would change are not exactly the ones this dialog listed:
   the page reloads and the dialog opens again with the fresh list (backend src/conts/mcp/write-conts/switches.ts). */
export function TurnAllSwitches({ a, busy, onWorking, reload }: { a: ActionsState; busy: boolean; onWorking: (working: boolean) => void; reload: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reopenAfterReload = useRef(false);
  const [turningOn, setTurningOn] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const switches = [{ key: MAIN_SWITCH, label: MAIN_LABEL, enabled: a.enabled }, ...a.list.map((x) => ({ key: x.key, label: x.name, enabled: x.enabled }))];
  const labelOf = (key: string) => switches.find((x) => x.key === key)?.label ?? key;
  const toChange = switches.filter((x) => x.enabled !== turningOn);
  const allOn = switches.every((x) => x.enabled);
  const allOff = switches.every((x) => !x.enabled);

  useEffect(() => {
    if (!reopenAfterReload.current) return;
    reopenAfterReload.current = false;
    dialog.current?.showModal();
  }, [a]);

  const ask = (enabled: boolean) => {
    setTurningOn(enabled);
    setError(null);
    dialog.current?.showModal();
  };
  const confirmChoice = async () => {
    const expected = toChange.map((x) => x.key);
    dialog.current?.close();
    setIsWorking(true);
    onWorking(true);
    setNotice(null);
    setError(null);
    try {
      const reply = await api.post<{ changed: string[] }>(`${SETTINGS_PATH}/all`, { enabled: turningOn, expected });
      setNotice(reply.changed.length ? `Turned ${turningOn ? "on" : "off"}: ${reply.changed.map(labelOf).join(", ")}.` : `Nothing changed: every switch was already ${turningOn ? "on" : "off"}.`);
      reload();
    } catch (caught) {
      if ((caught as { status?: number }).status === 409) {
        reopenAfterReload.current = true;
        setError(STALE);
        reload();
      } else {
        setError(errorText(caught));
      }
    } finally {
      setIsWorking(false);
      onWorking(false);
    }
  };

  const button = "rounded-md border border-border px-3 py-1.5 text-[12px] font-medium text-ink disabled:opacity-50";
  return (
    <div className="flex max-w-full flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} disabled={busy || isWorking || allOn} onClick={() => ask(true)}>
          Turn all on
        </button>
        <button type="button" className={button} disabled={busy || isWorking || allOff} onClick={() => ask(false)}>
          Turn all off
        </button>
      </div>
      {notice && <p role="status" className="text-right text-[11px] text-ink-muted">{notice}</p>}
      {error && error !== STALE && (
        <p role="alert" className="text-right text-[11px] text-err">
          {error}
        </p>
      )}
      <dialog
        ref={dialog}
        aria-label={turningOn ? "Turn all AI actions on" : "Turn all AI actions off"}
        className="w-[480px] max-w-[calc(100vw-32px)] rounded-md border border-border bg-surface p-0 text-ink shadow-stone backdrop:bg-black/40"
      >
        <div className="border-b border-border px-5 py-3 text-[14px] font-semibold">{turningOn ? "Turn all AI actions on?" : "Turn all AI actions off?"}</div>
        <div className="max-h-[60dvh] overflow-auto px-5 py-4 text-[12px] leading-6 text-ink-muted">
          {error === STALE && <p className="mb-3 text-err">{STALE}</p>}
          <p>{turningOn ? "This turns on:" : "This turns off:"}</p>
          <ul className="mt-1 list-disc pl-5 text-ink">
            {toChange.map((x) => (
              <li key={x.key}>{x.label}</li>
            ))}
          </ul>
          {turningOn ? (
            <p className="mt-3">High-risk actions still need Approve on this page. Every action still uses the person's own permissions, needs their yes, and counts toward the daily limits.</p>
          ) : (
            <p className="mt-3">The AI can then only look things up.</p>
          )}
        </div>
        <div className="flex justify-end gap-2 px-5 pb-4">
          <button type="button" className={button} autoFocus onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="button" className="rounded-md bg-primary px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" disabled={!toChange.length} onClick={() => void confirmChoice()}>
            {turningOn ? "Turn all on" : "Turn all off"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
