import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useConfirm } from './ConfirmDialog';
import { holdUnsavedWork } from '../lib/unsavedWork';
import { Button } from './Button';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not([disabled]):not([readonly]):not([type=hidden]):not([type=checkbox]):not([type=radio]), select:not([disabled]), textarea:not([disabled])';

export function DialogFrame({ label, onClose, busy, dirty, children, className, panelClassName, panelStyle, role = 'dialog', initialFocus = 'field' }: {
  label: string; onClose: () => void; busy?: boolean; dirty?: boolean; children: ReactNode;
  className?: string;
  panelClassName?: string; panelStyle?: CSSProperties;
  role?: 'dialog' | 'alertdialog';
  initialFocus?: 'field' | 'panel';
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const typed = useRef(false);
  const [discard, ask] = useConfirm();
  const state = useRef({ onClose, busy, dirty });
  state.current = { onClose, busy, dirty };

  const requestClose = useCallback(async () => {
    const s = state.current;
    if (s.busy) return;
    if (s.dirty ?? typed.current) {
      const r = await ask({ title: 'Discard your changes?', body: 'What you typed in this dialog will not be saved.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true });
      if (r === null) return;
    }
    state.current.onClose();
  }, [ask]);

  useEffect(() => {
    const returnTo = document.activeElement as HTMLElement | null;
    const p = panel.current;
    if (p && !p.contains(document.activeElement)) {
      const first = initialFocus === 'field' ? p.querySelector<HTMLElement>(FIELD) : null;
      (first ?? p).focus({ preventScroll: true });
    }
    return () => { if (returnTo?.isConnected) returnTo.focus({ preventScroll: true }); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const p = panel.current;
    if (!p) return;
    let release: (() => void) | null = null;
    const mark = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-dialog-ignore-dirty]')) return;
      typed.current = true;
      if (state.current.dirty !== false) release ??= holdUnsavedWork();
    };
    p.addEventListener('input', mark);
    p.addEventListener('change', mark);
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Escape' && e.key !== 'Tab') || e.defaultPrevented) return;
      const modals = [...document.querySelectorAll('[role=dialog][aria-modal=true], [role=alertdialog]')];
      if (modals.length && modals[modals.length - 1] !== overlay.current) return;
      if (e.key === 'Escape') { e.preventDefault(); void requestClose(); return; }
      const items = [...p.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || at === p)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
      else if (!p.contains(at)) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { p.removeEventListener('input', mark); p.removeEventListener('change', mark); document.removeEventListener('keydown', onKey); release?.(); };
  }, [requestClose]);
  useEffect(() => (dirty ? holdUnsavedWork() : undefined), [dirty]);

  return (
    <div ref={overlay} role={role} aria-modal="true" aria-label={label}
      className={className ?? 'fixed inset-0 z-[60] grid place-items-center p-4 sm:p-6 bg-[var(--color-surface-scrim)] [animation:fade-in_var(--motion-standard)_var(--ease-out)_both]'}>
      <div onClick={() => void requestClose()} className="absolute inset-0" aria-hidden />
      <div ref={panel} tabIndex={-1} className={`outline-none ${panelClassName ?? 'relative w-full'}`} style={panelStyle}>
        {children}
      </div>
      {discard}
    </div>
  );
}

const MODAL_SIZE = { sm: 420, md: 560, lg: 860 } as const;
const OVERLAY = 'ds-dialog-overlay fixed inset-0 grid place-items-center p-4 sm:p-6 bg-[var(--color-surface-scrim)] [animation:fade-in_var(--motion-standard)_var(--ease-out)_both]';

export function Modal({ title, sub, onClose, children, footer, width = 460, busy, dirty, onSubmit, body = 'padded', layer, size, eyebrow, aside, footNote }: {
  title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number;
  busy?: boolean; dirty?: boolean; onSubmit?: () => void; body?: 'padded' | 'flush' | 'raw'; layer?: 'over';
  size?: keyof typeof MODAL_SIZE; eyebrow?: string; aside?: ReactNode; footNote?: ReactNode;
}) {
  const main = body === 'raw' ? children
    : <div className={`ds-dialog-body flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col${body === 'flush' ? '' : ' pt-[18px] pb-5 px-6 max-sm:px-4 gap-[18px]'}`}>{children}</div>;
  const inner = (
    <>
      <div className="ds-dialog-head flex-none pt-5 px-6 max-sm:px-4 pb-4 flex flex-col gap-1 [border-bottom:1px_solid_var(--color-line-soft)]">
        {eyebrow && <span className="ds-eyebrow mb-1">{eyebrow}</span>}
        <h2 className="m-0 text-title leading-[1.3] font-bold [text-wrap:pretty]">{title}</h2>
        {sub && <div className="m-0 text-copy leading-[1.5] text-muted-ink [text-wrap:pretty]">{sub}</div>}
      </div>
      {aside && body !== 'raw'
        ? <div className="ds-dialog-split">{main}<aside className="ds-dialog-aside">{aside}</aside></div>
        : main}
      {footer != null && (
        <div className="ds-dialog-foot flex-none py-[14px] px-6 max-sm:px-4 [border-top:1px_solid_var(--color-line-soft)] bg-card flex items-center justify-end gap-2 flex-wrap">
          {footNote && <span className="ds-dialog-note">{footNote}</span>}
          {footer}
        </div>
      )}
    </>
  );
  return createPortal(
    <DialogFrame label={title} onClose={onClose} busy={busy} dirty={dirty}
      className={`${OVERLAY} ${layer === 'over' ? 'z-[80]' : 'z-[60]'}`}
      panelClassName="ds-dialog-panel relative w-full max-h-[calc(100dvh-32px)] flex flex-col bg-card rounded-[var(--radius-dialog)] overflow-hidden [box-shadow:var(--shadow-overlay)] [animation:dialog-in_var(--motion-slow)_var(--ease-out)_both]"
      panelStyle={{ maxWidth: size ? MODAL_SIZE[size] : (aside ? Math.max(width, MODAL_SIZE.lg) : width) }}>
      {onSubmit
        ? <form className="contents" onSubmit={e => { e.preventDefault(); onSubmit(); }}>{inner}</form>
        : inner}
    </DialogFrame>,
    document.body,
  );
}

export function FormModal({ title, sub, onClose, onSubmit, submitLabel, canSubmit, disabledReason = 'Fill the required fields first', width = 480, busy, children, size, eyebrow, aside }: {
  title: string; sub?: ReactNode; onClose: () => void; onSubmit: () => void; submitLabel: string; canSubmit: boolean;
  disabledReason?: string; width?: number; busy?: boolean; children: ReactNode;
  size?: 'sm' | 'md' | 'lg'; eyebrow?: string; aside?: ReactNode;
}) {
  return (
    <Modal title={title} sub={sub} onClose={onClose} width={width} size={size} eyebrow={eyebrow} aside={aside} busy={busy} onSubmit={() => { if (canSubmit) onSubmit(); }}
      footer={<>
        <Button size="sm" variant="secondary" type="button" onClick={onClose} disabled={busy} disabledReason="Working on it.">Cancel</Button>
        <Button size="sm" variant="primary" type="submit" loading={busy} disabled={!canSubmit} disabledReason={disabledReason}>{submitLabel}</Button>
      </>}>
      {children}
    </Modal>
  );
}
