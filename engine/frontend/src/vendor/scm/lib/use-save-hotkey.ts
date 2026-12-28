import { useEffect, useRef } from 'react';

export const SAVE_HOTKEY_HINT = 'F3 saves';

export const isSaveHotkey = (e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean =>
  (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey)
  || ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's');

export function useSaveHotkey(onSave: () => void, enabled: boolean): void {
  const latest = useRef(onSave);
  latest.current = onSave;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isSaveHotkey(e)) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
