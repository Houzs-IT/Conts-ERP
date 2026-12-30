import { useState, type ReactElement } from 'react';
import { MessageCircle } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { Button, ButtonLink } from '../../components/Button';
import { KeyFacts } from '../../components/KeyFacts';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { phone as formatPhone, whatsappHref } from '../../lib/phone';

/** Who gets the sign-in, and which roster holds them (POST {rosterApi}/{id}/access). */
export interface AccessTarget { id: string; name: string; employeeId: string | null; phone: string | null; rosterApi: string; appNote: string }

interface SignIn { employeeId: string; pin: string }

const FULL_WIDTH_ON_PHONE = 'max-sm:basis-full';

function signInMessage(name: string, { employeeId, pin }: SignIn, link: string): string {
  return `Hi ${name}, this is your sign-in for The Conts app.\n\n`
    + `1. On your phone, open ${link}\n2. Employee ID: ${employeeId}\n3. PIN: ${pin}\n\n`
    + 'The first time, it asks you to choose your own PIN.';
}

/** "Give app access" / "Reset PIN": the worker's employee ID (made on first access) and their first PIN, shown once. */
export function AccessModal({ target, given0, onClose, onDone }: {
  target: AccessTarget; given0?: SignIn; onClose: () => void; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // given0: the sign-in was just made by Add employee, so the PIN is shown straight away.
  const [given, setGiven] = useState<SignIn | null>(given0 ?? null);
  const chatHref = whatsappHref(target.phone);

  async function submit() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      setGiven(await api.post<SignIn>(`${target.rosterApi}/${target.id}/access`, {}));
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not give access. Try again in a moment.');
    } finally { setBusy(false); }
  }

  const title = given ? `Sign-in for ${target.name}` : target.employeeId ? `Reset PIN for ${target.name}` : `Give ${target.name} app access`;
  return (
    <Modal title={title} eyebrow="App access" size="sm" onClose={onClose}
      footer={given
        ? <SignInActions name={target.name} message={signInMessage(target.name, given, `${window.location.origin}/portal`)} chatHref={chatHref} onClose={onClose} />
        : <>
            <Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button size="sm" variant="primary" loading={busy} onClick={() => void submit()}>{target.employeeId ? 'Reset PIN' : 'Give app access'}</Button>
          </>}>
      {given ? (
        <div className="flex flex-col gap-4 text-copy">
          <KeyFacts cols={2} className="[&_dd]:text-headline! [&_dd]:mt-1.5! [&_dd]:font-semibold!"
            items={[['Employee ID', given.employeeId], ['First PIN', <span key="pin" className="tracking-[0.16em]">{given.pin}</span>]]} />
          <span className="text-meta text-muted-ink text-pretty">
            {chatHref
              ? <>Send it to the number HR has saved: <b className="text-ink">{formatPhone(target.phone)}</b>. </>
              : 'No phone saved, so give it to them in person. '}
            The PIN is shown only now. They choose their own when they sign in.
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <span className="text-meta text-muted-ink text-pretty">
            {target.employeeId
              ? `${target.name} keeps employee ID ${target.employeeId} and gets a new 6-digit PIN. Their old PIN stops working and they are signed out on every phone.`
              : `${target.name} gets the next employee ID (EMP-...) and a 6-digit PIN. ${target.appNote}`}
          </span>
          {error && <div role="alert" className="rounded-control bg-danger-bg py-3 px-3.5 text-meta text-danger">{error}</div>}
        </div>
      )}
    </Modal>
  );
}

function SignInActions({ name, message, chatHref, onClose }: { name: string; message: string; chatHref: string; onClose: () => void }): ReactElement {
  const toast = useToast();

  async function copyMessage(): Promise<void> {
    try {
      await navigator.clipboard.writeText(message);
      toast({ tone: 'success', title: 'Copied.', body: `Paste it in a private message to ${name}.` });
    } catch {
      toast({ tone: 'warning', title: 'Could not copy. Give them the ID and PIN by hand.' });
    }
  }

  return (
    <>
      <Button size="sm" variant="tertiary" className={FULL_WIDTH_ON_PHONE} onClick={onClose}>Done</Button>
      <Button size="sm" variant={chatHref ? 'secondary' : 'primary'} className={FULL_WIDTH_ON_PHONE}
        onClick={() => void copyMessage()}>
        Copy message
      </Button>
      {chatHref && (
        <ButtonLink size="sm" variant="primary" className={FULL_WIDTH_ON_PHONE} icon={<MessageCircle size={16} aria-hidden />}
          href={`${chatHref}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
          Send on WhatsApp
        </ButtonLink>
      )}
    </>
  );
}
