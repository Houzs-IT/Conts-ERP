import type { ReactNode } from 'react';

/** One card on System > AI Connector: title, one-line sub, an optional right slot (a switch, buttons) and its body. */
export function Section({ title, sub, right, children, id }: { title: ReactNode; sub?: string; right?: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-card border border-solid border-line bg-card p-4 sm:p-5 flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0 flex-[1_1_320px]">
          <h2 className="m-0 text-[15px] font-semibold">{title}</h2>
          {sub && <p className="m-0 text-meta text-muted-ink">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="m-0 text-copy text-muted-ink">{children}</p>;

/** One switch row on the overview (GET /api/ai-connector/admin/overview -> actions.list). */
export type ActionSwitch = { key: string; label: string; name: string; changes: string; needs: string; isHighRisk: boolean; enabled: boolean };
export type ActionsState = { ready: boolean; enabled: boolean; perDay: number; perDayHigh: number; confirmMinutes: number; list: ActionSwitch[] };
