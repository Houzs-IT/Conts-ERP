/** Column widths a person dragged (engine/frontend/src/lib/columnResize.ts), kept in this browser. */
const keyFor = (key: string) => `table-widths:${key}`;

export const columnWidths = {
  read(key: string): Record<string, number> {
    try { return JSON.parse(localStorage.getItem(keyFor(key)) ?? '{}') ?? {}; } catch { return {}; }
  },
  save(key: string, widths: Record<string, number>) {
    try {
      if (Object.keys(widths).length) localStorage.setItem(keyFor(key), JSON.stringify(widths));
      else localStorage.removeItem(keyFor(key));
    } catch { /* private window: the widths hold until the page is left */ }
  },
};
