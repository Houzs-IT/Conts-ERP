import { useEffect, useRef, useState, type FormEvent, type ReactElement, type ReactNode, type Ref } from 'react';
import { Check, Mail, MessageCircle, Phone } from 'lucide-react';
import { Button, ButtonLink } from './Button';
import { EmployeeIdInput } from './inputs/EmployeeIdInput';
import { errorMessage } from '../lib/api';
import { useSession } from '../lib/session';

interface PinHelpStepsProps { onClose: () => void; supportPhone: string; employeeNo: string }
interface ReachOfficeProps { supportPhone: string; employeeNo: string }

/** The server answers every ID the same way, so the words after asking are "if", never "we sent". */
type Step =
  | { name: 'ask' }
  | { name: 'emailed'; hasResent: boolean }
  | { name: 'office' };
type Route = 'link' | 'office';

// The browser's own modal dialog keeps focus inside, closes on Escape and returns focus to the button that opened it.
export function PinHelpSheet({ open, ...content }: PinHelpStepsProps & { open: boolean }): ReactElement {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} onClose={content.onClose} aria-labelledby="pin-help-title"
      // A tap on the dimmed area outside the sheet closes it; the sheet itself fills the dialog box.
      onClick={e => { if (e.target === e.currentTarget) content.onClose(); }}
      className="m-0 mt-auto sm:m-auto w-full max-w-none sm:max-w-[400px] p-0 border-0 bg-transparent backdrop:bg-[var(--color-surface-scrim)]">
      <div className="bg-card text-ink rounded-t-[20px] sm:rounded-card shadow-[var(--shadow-overlay)] px-5 pt-5 pb-[max(20px,env(safe-area-inset-bottom))] flex flex-col gap-4">
        {open && <PinHelpSteps {...content} />}
      </div>
    </dialog>
  );
}

function PinHelpSteps({ onClose, supportPhone, employeeNo }: PinHelpStepsProps): ReactElement {
  const { requestPin } = useSession();
  const [digits, setDigits] = useState(employeeNo);
  const [step, setStep] = useState<Step>({ name: 'ask' });
  const [pending, setPending] = useState<Route | null>(null);
  const [error, setError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => { if (step.name !== 'ask') headingRef.current?.focus(); }, [step.name]);

  async function sendRequest(route: Route): Promise<void> {
    if (pending) return;
    if (!digits) { setError('Enter your employee ID.'); return; }
    setPending(route); setError('');
    try {
      await requestPin(`EMP-${digits}`, route === 'office');
      setStep(route === 'office' ? { name: 'office' } : { name: 'emailed', hasResent: step.name === 'emailed' });
    } catch (err) {
      setError(errorMessage(err, 'Could not reach the server. Check your connection and try again.'));
    } finally { setPending(null); }
  }

  const reach = { supportPhone, employeeNo: digits };
  if (step.name === 'ask') {
    return <AskStep digits={digits} onDigitsChange={setDigits} error={error} isSending={pending === 'link'}
      onSend={() => void sendRequest('link')} onClose={onClose} reach={reach} />;
  }
  return (
    <>
      {step.name === 'emailed'
        ? <EmailedStep headingRef={headingRef} employeeNo={digits} error={error} pending={pending}
            hasResent={step.hasResent && !pending && !error} onSend={route => void sendRequest(route)} />
        : <OfficeStep headingRef={headingRef} reach={reach} />}
      <Button type="button" variant="tertiary" size="touch" onClick={onClose} style={{ width: '100%' }}>Back to sign in</Button>
    </>
  );
}

function AskStep({ digits, onDigitsChange, error, isSending, onSend, onClose, reach }: {
  digits: string; onDigitsChange: (digits: string) => void; error: string; isSending: boolean;
  onSend: () => void; onClose: () => void; reach: ReachOfficeProps;
}): ReactElement {
  function handleSubmit(e: FormEvent): void {
    e.preventDefault();
    onSend();
  }
  return (
    <>
      <StepHeading title="Forgot your PIN?">Enter your employee ID to get a new one. Your ID stays the same.</StepHeading>
      <form noValidate className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <ErrorNote message={error} />
        <EmployeeIdInput value={digits} onChange={onDigitsChange} />
        <Button type="submit" variant="primary" size="touch" loading={isSending} style={{ width: '100%' }}>Get a new PIN</Button>
      </form>
      <ReachOffice lead="Need it right now? Reach the office:" {...reach} />
      <Button type="button" variant="tertiary" size="touch" onClick={onClose} style={{ width: '100%' }}>Close</Button>
    </>
  );
}

function EmailedStep({ headingRef, employeeNo, error, pending, hasResent, onSend }: {
  headingRef: Ref<HTMLHeadingElement>; employeeNo: string; error: string; pending: Route | null; hasResent: boolean;
  onSend: (route: Route) => void;
}): ReactElement {
  return (
    <>
      <StepIcon tone="bg-success-bg text-success"><Mail size={20} /></StepIcon>
      <StepHeading headingRef={headingRef} title="Check your email">
        If <b className="text-ink">EMP-{employeeNo}</b> is your employee ID and we have your email, a link is on its way. Open it to choose a new PIN. It works for 60 minutes. If we have no email for you, the office has your request.
      </StepHeading>
      <ErrorNote message={error} />
      <div>
        <Button type="button" variant="secondary" size="touch" loading={pending === 'link'} onClick={() => onSend('link')} style={{ width: '100%' }}>
          Send it again
        </Button>
        <p role="status" className={`m-0 text-meta text-success text-center ${hasResent ? 'mt-2' : ''}`}>
          {hasResent && 'Asked again. Use the newest email.'}
        </p>
      </div>
      <div className="flex flex-col gap-2 pt-3.5 [border-top:1px_solid_var(--color-line-soft)]">
        <span className="text-copy text-muted-ink">No email, or cannot open it?</span>
        <Button type="button" variant="secondary" size="touch" loading={pending === 'office'} onClick={() => onSend('office')} style={{ width: '100%' }}>
          Ask the office for a new PIN
        </Button>
      </div>
    </>
  );
}

function OfficeStep({ headingRef, reach }: { headingRef: Ref<HTMLHeadingElement>; reach: ReachOfficeProps }): ReactElement {
  return (
    <>
      <StepIcon tone="bg-success-bg text-success"><Check size={20} /></StepIcon>
      <StepHeading headingRef={headingRef} title="The office has been asked">
        If <b className="text-ink">EMP-{reach.employeeNo}</b> is your employee ID, the office will send a new PIN to your phone. No need to ask again.
      </StepHeading>
      <ReachOffice lead="Waiting too long, or changed your number?" {...reach} />
    </>
  );
}

function StepIcon({ tone, children }: { tone: string; children: ReactNode }): ReactElement {
  return <span aria-hidden className={`size-11 flex-none rounded-full grid place-items-center ${tone}`}>{children}</span>;
}

function StepHeading({ headingRef, title, children }: { headingRef?: Ref<HTMLHeadingElement>; title: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      <h2 id="pin-help-title" ref={headingRef} tabIndex={-1} className="m-0 text-title font-semibold outline-none">{title}</h2>
      <p className="m-0 text-copy text-muted-ink text-pretty">{children}</p>
    </div>
  );
}

function ErrorNote({ message }: { message: string }): ReactElement | null {
  if (!message) return null;
  return <div role="alert" className="[border-left:2px_solid_var(--color-critical-line)] bg-critical-bg py-3 px-3.5 text-meta text-danger">{message}</div>;
}

function ReachOffice({ lead, supportPhone, employeeNo }: ReachOfficeProps & { lead: string }): ReactElement {
  // The server sends the number formatted with its country code (+60 11-...), so its digits dial as they are. Not
  // lib/phone: its phone library would join the first download every page waits for.
  const digits = supportPhone.replace(/\D/g, '');
  const message = encodeURIComponent(`Hi, I forgot my PIN for the field app. My employee ID is EMP-${employeeNo}`);
  return (
    <div className="flex flex-col gap-2 pt-3.5 [border-top:1px_solid_var(--color-line-soft)]">
      {digits ? (
        <>
          <span className="text-copy text-muted-ink">{lead}</span>
          <div className="grid grid-cols-2 gap-2">
            <ButtonLink variant="secondary" size="touch" href={`tel:+${digits}`} icon={<Phone size={18} aria-hidden />}>Call</ButtonLink>
            <ButtonLink variant="secondary" size="touch" href={`https://wa.me/${digits}?text=${message}`} target="_blank" rel="noreferrer"
              icon={<MessageCircle size={18} aria-hidden />}>
              WhatsApp
            </ButtonLink>
          </div>
          <span className="text-meta text-muted-ink text-center tabular-nums">{supportPhone}</span>
        </>
      ) : (
        <p className="m-0 text-copy">Ask the office or your supervisor for a new PIN.</p>
      )}
    </div>
  );
}
