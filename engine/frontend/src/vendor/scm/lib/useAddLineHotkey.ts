import { useEffect } from 'react';

export function useAddLineHotkey(onAddLine: () => void, enabled: boolean = true): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Insert') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && el.isContentEditable) return;
      e.preventDefault();
      onAddLine();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onAddLine, enabled]);
}
