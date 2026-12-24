import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type ReactNode,
} from 'react';

const backdrop: CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.28)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  zIndex: 3001, padding: 'var(--space-4)',
};
const card: CSSProperties = {
  background: 'var(--c-paper)', border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-3)',
  width: 'min(440px, 95vw)', padding: 'var(--space-5)',
};
const titleStyle: CSSProperties = {
  fontFamily: 'var(--font-title)', fontWeight: 700, fontSize: 'var(--fs-18, 18px)',
  color: 'var(--c-ink)', margin: '0 0 var(--space-2)',
};
const bodyStyle: CSSProperties = {
  fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)', color: 'var(--c-ink)',
  margin: '0 0 var(--space-3)', whiteSpace: 'pre-wrap', lineHeight: 1.5,
};
const inputStyle: CSSProperties = {
  width: '100%', boxSizing: 'border-box',
  fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-14, 14px)', color: 'var(--c-ink)',
  padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-md)',
  border: '1px solid var(--line-strong)', background: 'var(--c-paper)',
};
const errStyle: CSSProperties = {
  fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-12, 12px)',
  color: 'var(--c-danger, #c0392b)', margin: 'var(--space-2) 0 0',
};
const actions: CSSProperties = { display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)', marginTop: 'var(--space-4)' };
const btnBase: CSSProperties = {
  fontFamily: 'var(--font-button)', fontSize: 'var(--fs-13)', fontWeight: 700,
  padding: 'var(--space-2) var(--space-4)', borderRadius: 'var(--radius-md)', cursor: 'pointer',
};
const ghostBtn: CSSProperties = { ...btnBase, border: '1px solid var(--line)', background: 'var(--c-paper)', color: 'var(--c-ink)' };
const primaryBtn: CSSProperties = { ...btnBase, border: '1px solid var(--c-orange)', background: 'var(--c-orange)', color: '#fff' };

export type PromptOpts = {
  title: string;
  body?: ReactNode;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  validate?: (value: string) => string | null;
  multiline?: boolean;
  renderField?: (field: { value: string; onChange: (value: string) => void }) => ReactNode;
};

export type PromptDialogProps = PromptOpts & {
  onConfirm: (value: string) => void;
  onCancel: () => void;
};

export const PromptDialog = ({
  title, body, defaultValue = '', placeholder, confirmLabel = 'Confirm', cancelLabel = 'Cancel',
  validate, multiline, renderField, onConfirm, onCancel,
}: PromptDialogProps) => {
  const [value, setValue] = useState(defaultValue);
  const [error, setError] = useState<string | null>(null);

  const fieldRef = useRef<HTMLDivElement>(null);

  useEffect(() => { fieldRef.current?.querySelector('input')?.focus(); }, []);

  const changeValue = (next: string) => { setValue(next); if (error) setError(null); };
  const submit = () => {
    const err = validate ? validate(value) : null;
    if (err) { setError(err); return; }
    onConfirm(value);
  };

  const submitOnEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    const isOwnInput = event.target instanceof HTMLInputElement && fieldRef.current?.contains(event.target);
    if (event.key === 'Enter' && isOwnInput) { event.preventDefault(); submit(); }
  };

  return (
    <div style={backdrop} onClick={onCancel} role="presentation">
      <div style={card} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <h2 style={titleStyle}>{title}</h2>
        {body != null && <p style={bodyStyle}>{body}</p>}
        {renderField ? (
          <div ref={fieldRef} onKeyDown={submitOnEnter}>{renderField({ value, onChange: changeValue })}</div>
        ) : multiline ? (
          <textarea
            style={{ ...inputStyle, minHeight: 80, resize: 'vertical' }}
            aria-label={title}
            aria-invalid={error !== null}
            aria-describedby={error ? PROMPT_ERROR_ID : undefined}
            value={value}
            placeholder={placeholder}
            autoFocus
            onChange={(e) => { setValue(e.target.value); if (error) setError(null); }}
          />
        ) : (
          <input
            style={inputStyle}
            aria-label={title}
            aria-invalid={error !== null}
            aria-describedby={error ? PROMPT_ERROR_ID : undefined}
            value={value}
            placeholder={placeholder}
            autoFocus
            onChange={(e) => { setValue(e.target.value); if (error) setError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
          />
        )}
        {error && <p id={PROMPT_ERROR_ID} role="alert" style={errStyle}>{error}</p>}
        <div style={actions}>
          <button type="button" style={ghostBtn} onClick={onCancel}>{cancelLabel}</button>
          <button type="button" style={primaryBtn} onClick={submit}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
};

const PROMPT_ERROR_ID = 'prompt-dialog-error';

type PromptFn = (opts: PromptOpts) => Promise<string | null>;

const PromptContext = createContext<PromptFn | null>(null);

export function PromptProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(PromptOpts & { id: number; resolve: (v: string | null) => void }) | null>(null);
  const lastPromptId = useRef(0);
  const prompt = useCallback<PromptFn>(
    (opts) => new Promise<string | null>((resolve) => {
      lastPromptId.current += 1;
      const id = lastPromptId.current;
      setState((prev) => { prev?.resolve(null); return { ...opts, id, resolve }; });
    }),
    [],
  );
  const settle = (v: string | null) => setState((s) => { s?.resolve(v); return null; });
  return (
    <PromptContext.Provider value={prompt}>
      {children}
      {state && (
        <PromptDialog
          key={state.id}
          title={state.title}
          body={state.body}
          defaultValue={state.defaultValue}
          placeholder={state.placeholder}
          confirmLabel={state.confirmLabel}
          cancelLabel={state.cancelLabel}
          validate={state.validate}
          multiline={state.multiline}
          renderField={state.renderField}
          onConfirm={(v) => settle(v)}
          onCancel={() => settle(null)}
        />
      )}
    </PromptContext.Provider>
  );
}

export function usePrompt(): PromptFn {
  const prompt = useContext(PromptContext);
  if (!prompt) throw new Error('usePrompt must be used within <PromptProvider>');
  return prompt;
}
