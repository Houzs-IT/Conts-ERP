import type { ReactNode } from 'react';

const SAVE_BAR = 'sticky bottom-[var(--sticky-bottom-offset,0px)] z-[2] flex items-center justify-between gap-3 flex-wrap py-3 px-5 max-md:px-4 bg-card [border-top:1px_solid_var(--color-line)]';

export function SaveBar({ children }: { children: ReactNode }) {
  return <div className={SAVE_BAR}>{children}</div>;
}
