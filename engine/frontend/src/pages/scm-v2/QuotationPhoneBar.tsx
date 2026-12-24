import { useRef, type ReactElement } from 'react';
import { Ellipsis, Printer, X, type LucideIcon } from 'lucide-react';
import { Button } from '../../components/Button';
import { cn } from '../../lib/utils';

export interface QuotationAction {
  label: string;
  icon: LucideIcon;
  isIconPhoneOnly?: boolean;
  variant: 'primary' | 'secondary' | 'ghost' | 'danger';
  phoneSlot: 'bar' | 'step' | 'reuse' | 'danger';
  isDisabled?: boolean;
  onPress: () => void;
}

const PHONE_ICON_BUTTON = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-primary-ink hover:bg-primary-soft';

export function QuotationPhoneBar({ actions, onPrint }: { actions: readonly QuotationAction[]; onPrint: () => void }): ReactElement {
  const sheetRef = useRef<HTMLDialogElement>(null);
  const actionsIn = (slot: QuotationAction['phoneSlot']): QuotationAction[] => actions.filter((action) => action.phoneSlot === slot);
  const barActions = actionsIn('bar');
  const dangerActions = actionsIn('danger');
  const sheetGroups = [[...actionsIn('step'), ...actionsIn('reuse')], dangerActions].filter((group) => group.length > 0);
  const closeSheet = (): void => sheetRef.current?.close();

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 px-3 pb-6 pt-2.5 shadow-slab backdrop-blur-sm md:hidden">
        <div className="flex items-center gap-2">
          {barActions.map(({ label, icon: Icon, variant, isDisabled, onPress }) => (
            <Button key={label} variant={variant} icon={<Icon size={16} className="shrink-0" />} disabled={isDisabled} onClick={onPress} className="min-h-11 min-w-0 flex-1">{label}</Button>
          ))}
          {barActions.length === 0
            ? <Button variant="secondary" icon={<Printer size={16} />} onClick={onPrint} className="min-h-11 min-w-0 flex-1">Print PDF</Button>
            : <button type="button" aria-label="Print PDF" onClick={onPrint} className={PHONE_ICON_BUTTON}><Printer size={17} /></button>}
          {sheetGroups.length > 0 && (
            <button type="button" aria-label="More actions" aria-haspopup="dialog" onClick={() => sheetRef.current?.showModal()} className={PHONE_ICON_BUTTON}><Ellipsis size={17} /></button>
          )}
        </div>
      </div>
      <dialog
        ref={sheetRef}
        aria-label="More actions"
        onClick={(event) => { if (event.target === event.currentTarget) closeSheet(); }}
        className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border-t border-border bg-surface p-0 text-ink shadow-slab backdrop:bg-black/40"
      >
        <div className="px-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-2">
          <div className="flex items-center justify-between pl-3">
            <h2 className="text-[16px] font-bold">More actions</h2>
            <button type="button" aria-label="Close" onClick={closeSheet} className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-dim hover:text-ink"><X size={18} /></button>
          </div>
          {sheetGroups.map((group) => (
            <ul key={group[0].label} className="mt-1 border-border-subtle [&+ul]:border-t [&+ul]:pt-1">
              {group.map(({ label, icon: Icon, isDisabled, onPress }) => (
                <li key={label}>
                  <button type="button" disabled={isDisabled} onClick={() => { closeSheet(); onPress(); }}
                    className={cn('flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] font-semibold hover:bg-surface-dim disabled:opacity-50', group === dangerActions ? 'text-err' : 'text-ink')}>
                    <Icon size={18} className="shrink-0" />{label}
                  </button>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </dialog>
    </>
  );
}
