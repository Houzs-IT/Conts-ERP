import {
  createContext, useCallback, useContext, useRef, useState,
  type CSSProperties, type ReactNode,
} from 'react';

const LIST_FROM = 8;

const backdrop: CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.28)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  zIndex: 3001, padding: 'var(--space-4)',
};
const card: CSSProperties = {
  background: 'var(--c-paper)', border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-3)',
  width: 'min(440px, 95vw)', padding: 'var(--space-5)',
  maxHeight: 'calc(100vh - 2 * var(--space-4))', display: 'flex', flexDirection: 'column', overflow: 'hidden',
};
const titleStyle: CSSProperties = {
  fontFamily: 'var(--font-title)', fontWeight: 700, fontSize: 'var(--fs-18, 18px)',
  color: 'var(--c-ink)', margin: '0 0 var(--space-2)',
};
const bodyStyle: CSSProperties = {
  fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)', color: 'var(--c-ink)',
  margin: '0 0 var(--space-4)', whiteSpace: 'pre-wrap', lineHeight: 1.5,
};
const optionsWrap: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', overflowY: 'auto', minHeight: 0 };
const searchStyle: CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: 'var(--space-2) var(--space-3)', margin: '0 0 var(--space-2)',
  border: '1px solid var(--line-strong)', borderRadius: 'var(--radius-md)', background: 'var(--c-paper)',
  color: 'var(--c-ink)', fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)',
};
const listWrap: CSSProperties = {
  listStyle: 'none', margin: 0, padding: 0, overflowY: 'auto', minHeight: 0,
  border: '1px solid var(--line)', borderRadius: 'var(--radius-md)', background: 'var(--c-paper)',
};
const listBtn: CSSProperties = {
  width: '100%', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2,
  padding: 'var(--space-2) var(--space-3)', border: 'none', background: 'transparent', color: 'var(--c-ink)',
  cursor: 'pointer', fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)',
};
const listDetail: CSSProperties = { fontSize: 'var(--fs-11)', color: 'var(--fg-muted)' };
const optionBtn: CSSProperties = {
  fontFamily: 'var(--font-button)', fontSize: 'var(--fs-13)', fontWeight: 700,
  padding: 'var(--space-3) var(--space-4)', borderRadius: 'var(--radius-md)', cursor: 'pointer',
  border: '1px solid var(--c-orange)', background: 'var(--c-orange)', color: 'var(--fg-on-orange)',
  textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2,
};
const optionDetail: CSSProperties = { fontWeight: 400, fontSize: 'var(--fs-11)', opacity: 0.9 };
const cancelRow: CSSProperties = { display: 'flex', justifyContent: 'flex-end', marginTop: 'var(--space-3)' };
const ghostBtn: CSSProperties = {
  fontFamily: 'var(--font-button)', fontSize: 'var(--fs-13)', fontWeight: 700,
  padding: 'var(--space-2) var(--space-4)', borderRadius: 'var(--radius-md)', cursor: 'pointer',
  border: '1px solid var(--line)', background: 'var(--c-paper)', color: 'var(--c-ink)',
};

export type ChoiceOption = { value: string; label: string; detail?: string };
export type ChoiceOpts = {
  title: string;
  body?: ReactNode;
  options: ChoiceOption[];
  cancelLabel?: string;
};

export type ChoiceDialogProps = ChoiceOpts & {
  onPick: (value: string) => void;
  onCancel: () => void;
};

export const ChoiceDialog = ({ title, body, options, cancelLabel = 'Cancel', onPick, onCancel }: ChoiceDialogProps) => {
  const [query, setQuery] = useState('');
  const long = options.length > LIST_FROM;
  const needle = query.trim().toLowerCase();
  const shown = long && needle ? options.filter((o) => `${o.label} ${o.detail ?? ''}`.toLowerCase().includes(needle)) : options;
  return (
    <div style={backdrop} onClick={onCancel} role="presentation">
      <div style={card} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <h2 style={titleStyle}>{title}</h2>
        {body != null && <p style={bodyStyle}>{body}</p>}
        {long ? (
          <>
            <input type="search" aria-label="Search the list" placeholder="Search…" autoFocus value={query} style={searchStyle}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && shown.length === 1) onPick(shown[0].value); }} />
            <ul style={listWrap}>
              {shown.map((o, i) => (
                <li key={o.value} style={i === 0 ? undefined : { borderTop: '1px solid var(--line)' }}>
                  <button type="button" style={listBtn} className="hover:bg-surface-dim focus-visible:bg-surface-dim" onClick={() => onPick(o.value)}>
                    <span style={{ fontWeight: 600 }}>{o.label}</span>
                    {o.detail && <span style={listDetail}>{o.detail}</span>}
                  </button>
                </li>
              ))}
              {shown.length === 0 && (
                <li style={{ padding: 'var(--space-3)', color: 'var(--fg-muted)', fontSize: 'var(--fs-13)' }}>Nothing matches “{query.trim()}”.</li>
              )}
            </ul>
          </>
        ) : (
          <div style={optionsWrap}>
            {options.map((o) => (
              <button key={o.value} type="button" style={optionBtn} onClick={() => onPick(o.value)}>
                <span>{o.label}</span>
                {o.detail && <span style={optionDetail}>{o.detail}</span>}
              </button>
            ))}
          </div>
        )}
        <div style={cancelRow}>
          <button type="button" style={ghostBtn} onClick={onCancel}>{cancelLabel}</button>
        </div>
      </div>
    </div>
  );
};

type ChoiceFn = (opts: ChoiceOpts) => Promise<string | null>;

const ChoiceContext = createContext<ChoiceFn | null>(null);

export function ChoiceProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ChoiceOpts & { resolve: (v: string | null) => void; seq: number }) | null>(null);
  const seq = useRef(0);
  const choose = useCallback<ChoiceFn>(
    (opts) => new Promise<string | null>((resolve) => {
      seq.current += 1;
      const n = seq.current;
      setState((prev) => { prev?.resolve(null); return { ...opts, resolve, seq: n }; });
    }),
    [],
  );
  const settle = (v: string | null) => setState((s) => { s?.resolve(v); return null; });
  return (
    <ChoiceContext.Provider value={choose}>
      {children}
      {state && (
        <ChoiceDialog
          key={state.seq}
          title={state.title}
          body={state.body}
          options={state.options}
          cancelLabel={state.cancelLabel}
          onPick={(v) => settle(v)}
          onCancel={() => settle(null)}
        />
      )}
    </ChoiceContext.Provider>
  );
}

export function useChoice(): ChoiceFn {
  const choose = useContext(ChoiceContext);
  if (!choose) throw new Error('useChoice must be used within <ChoiceProvider>');
  return choose;
}
