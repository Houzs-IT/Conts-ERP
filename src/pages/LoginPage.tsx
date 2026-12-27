import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession, type TwoStep } from '../lib/session';
import { ApiFailure, api } from '../lib/api';
import { notMeasured } from '../lib/pageSpeedStart';
import Icon from '../components/Icon';
import { Logo } from '../components/Logo';
import { isDreamCrafterHost } from '../lib/navigation';
import { Button } from '../components/Button';
import { Field, PasswordField } from '../components/Field';
import { CodeInput } from '../components/inputs/CodeInput';
import { Segmented } from '../components/Metric';
import { pinPolicy } from '../lib/pin';
import { PinInput } from '../components/inputs/PinInput';
import { EmployeeIdInput } from '../components/inputs/EmployeeIdInput';
import { PinHelpSheet } from '../components/PinHelpSheet';
import '../styles/login.css';
import { go } from '../lib/go';
import { codeStepRemember, inPhoneApp } from '../lib/signInRemember';

type Screen = 'signin' | 'pin' | 'forgot' | 'change' | 'reset' | 'code';

const COPY: Record<Screen, { eyebrow: string; heading: string; sub: string; submit: string }> = {
  signin: { eyebrow: 'CONTS ERP', heading: 'Sign in', sub: 'Use the work email your administrator invited.', submit: 'Sign in' },
  pin: { eyebrow: 'FIELD APP', heading: 'Sign in', sub: 'Your employee ID and 6-digit PIN.', submit: 'Sign in' },
  forgot: { eyebrow: 'ACCOUNT RECOVERY', heading: 'Reset password', sub: 'We will email you a reset link.', submit: 'Send reset link' },
  change: { eyebrow: 'NEW PASSWORD', heading: 'Set a new password', sub: 'You signed in with a temporary password. Choose your own to continue.', submit: 'Save and continue' },
  reset: { eyebrow: 'ACCOUNT RECOVERY', heading: 'Set a new password', sub: 'Choose a new password for your account.', submit: 'Save and sign in' },
  code: { eyebrow: 'TWO-STEP SIGN-IN', heading: 'Enter your code', sub: 'Open your authenticator app and enter the 6-digit code for Conts ERP.', submit: 'Verify and sign in' },
};

const NEW_PIN_COPY = { eyebrow: 'NEW PIN', heading: 'Choose your PIN', sub: 'You signed in with a PIN from the office. Choose your own 6 digits.', submit: 'Save and sign in' };

type ResetLink =
  | { status: 'checking' }
  | { status: 'password' }
  | { status: 'pin'; employeeId: string }
  | { status: 'pinExpired' }
  | { status: 'invalid' };

function resetCopy(link: ResetLink): (typeof COPY)[Screen] {
  if (link.status === 'checking') return { ...COPY.reset, heading: 'Checking your link', sub: '' };
  if (link.status === 'pin') return { ...NEW_PIN_COPY, sub: `Choose 6 digits for ${link.employeeId}.` };
  if (link.status === 'pinExpired') return { ...NEW_PIN_COPY, heading: 'This link has expired', sub: 'Links work once, for 60 minutes. Ask for a new one and use the newest email.' };
  return COPY.reset;
}

const SUPPORT_PHONE = '+60 11-6133 3289';

/** A phone that signed in with a PIN opens on the PIN form next time; /portal always does, and so do the old
 *  /field and /worker links (main.tsx has already moved a #/field link to /field by now). */
const SIGNIN_KEY = 'conts.signin';
function startsOnPin(): boolean {
  if (/^\/(portal|field|worker)(\/|$)/.test(window.location.pathname)) return true;
  try { return localStorage.getItem(SIGNIN_KEY) === 'pin'; } catch { return false; }
}
function rememberSignIn(way: 'pin' | 'signin') {
  try { localStorage.setItem(SIGNIN_KEY, way); } catch { /* the email form shows next time instead */ }
}

export default function LoginPage({ forceChangePassword = false, resetToken = null }: { forceChangePassword?: boolean; resetToken?: string | null }) {
  const { user, logout, login, loginPin, verifyCode, requestReset, changePassword, resetPassword, checkResetToken } = useSession();
  const [screen, setScreen] = useState<Screen>(forceChangePassword ? 'change' : resetToken ? 'reset' : startsOnPin() ? 'pin' : 'signin');
  const [email, setEmail] = useState('');
  // The number after EMP-, which the box always shows.
  const [empNo, setEmpNo] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  // The Worker tab's own tick: off in a browser, where the phone may be shared, on inside the phone app.
  const [pinRemember, setPinRemember] = useState(() => inPhoneApp(window));
  const [codeRemember, setCodeRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [supportPhone, setSupportPhone] = useState(SUPPORT_PHONE);
  const [pinHelp, setPinHelp] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  // Set once the password is right on an account with two-step sign-in; the code is asked for next.
  const [twoStep, setTwoStep] = useState<TwoStep | null>(null);
  const [code, setCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  // Checked the moment the link opens, before anyone types a password — an
  // already-used or expired link otherwise renders an identical form and only
  // reveals the problem after a submit.
  const [link, setLink] = useState<ResetLink>({ status: 'checking' });

  // This screen shows at whatever address was asked for: its time is not that page's.
  useEffect(() => notMeasured(), []);

  useEffect(() => {
    let live = true;
    api.get<{ supportPhone: string }>('/settings/public')
      .then(r => { if (live && r?.supportPhone) setSupportPhone(r.supportPhone); })
      .catch(() => { /* the number above is shown instead */ });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!resetToken) return;
    let live = true;
    // Reset to "checking" immediately, not just on first mount — otherwise a
    // second link opened in the same tab session would keep showing whichever
    // stale result (form or error) the previous token left behind until the
    // new check resolves.
    setLink({ status: 'checking' });
    setError('');
    setPassword('');
    checkResetToken(resetToken)
      .then(({ employeeId }) => { if (live) setLink(employeeId ? { status: 'pin', employeeId } : { status: 'password' }); })
      .catch((err: unknown) => {
        if (!live) return;
        if (err instanceof ApiFailure && err.code === 'PIN_LINK_EXPIRED') { setLink({ status: 'pinExpired' }); return; }
        setLink({ status: 'invalid' });
        setError(err instanceof Error ? err.message : 'This reset link is invalid or has expired. Request a new one.');
      });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resetToken alone identifies this link
  }, [resetToken]);
  // owner.theconts.com is the owners' door; the server refuses staff there too.
  const ownerDoor = window.location.hostname.split('.')[0] === 'owner';
  // Dream Crafter's address (CONTS-0082) shows Dream Crafter's logo.
  const brand = isDreamCrafterHost(window.location.hostname) ? 'dreamCrafter' : 'theConts';
  // Office or Worker tab. The address follows it (/portal is the workers' door), so a refresh or a bookmark opens
  // the same tab, and the choice is remembered for the next sign-in on this device.
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const pickDoor = (way: 'signin' | 'pin') => {
    setScreen(way); setError(''); setPassword(''); rememberSignIn(way);
    navigate(way === 'pin' ? '/portal' : '/', { replace: true });
  };
  // A cleaner or technician on the first PIN from the office picks their own PIN, not a password.
  const newPin = screen === 'change' && !!user?.employeeId;
  const isPinReset = screen === 'reset' && link.status === 'pin';
  const isPinLink = isPinReset || (screen === 'reset' && link.status === 'pinExpired');
  const isChoosingPin = newPin || isPinReset;
  const isLinkOpen = screen !== 'reset' || link.status === 'password' || link.status === 'pin';
  const pinEntry = screen === 'pin' || isChoosingPin;
  const c = ownerDoor && screen === 'signin'
    ? { ...COPY.signin, eyebrow: 'OWNER PORTAL', sub: 'Use the email The Conts registered for your unit.' }
    : newPin
      ? NEW_PIN_COPY
    : screen === 'reset'
      ? resetCopy(link)
    : screen === 'code' && useBackup
      ? { ...COPY.code, heading: 'Enter a backup code', sub: 'Use one of the ten backup codes you saved when you set up two-step sign-in. Each works once.' }
      : COPY[screen];

  const policy = isChoosingPin ? pinPolicy(password) : [
    { label: 'At least 8 characters', ok: password.length >= 8 },
    { label: 'At least 1 uppercase letter', ok: /[A-Z]/.test(password) },
    { label: 'At least 1 digit', ok: /[0-9]/.test(password) },
  ];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (screen === 'forgot') { await requestReset(email); setSent(true); }
      else if (screen === 'change') { await changePassword(password); }
      else if (screen === 'code') { await verifyCode(twoStep!.challenge, code, codeRemember); }
      else {
        const res = screen === 'reset' ? await resetPassword(resetToken!, password)
          : screen === 'pin' ? await loginPin(`EMP-${empNo}`, password, pinRemember) : await login(email, password, remember);
        if (screen === 'pin' || screen === 'signin') rememberSignIn(screen);
        if (isPinReset) rememberSignIn('pin');
        if (res.twoStep) {
          setCodeRemember(codeStepRemember(screen as 'signin' | 'pin' | 'reset', remember, pinRemember));
          setTwoStep(res.twoStep); setUseBackup(res.twoStep.backupOnly); setCode(''); setPassword(''); setScreen('code');
        }
      }
    } catch (err: any) {
      // The five minutes between password and code ran out: start again from the password.
      if (err instanceof ApiFailure && err.code === 'CHALLENGE_EXPIRED') { setTwoStep(null); setScreen('signin'); setPassword(''); }
      // A refused PIN empties the boxes, so the next try starts from the first digit instead of six backspaces.
      if (screen === 'pin') setPassword('');
      setError(err?.message ?? 'Could not reach the server. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  function backToSignIn(): void {
    const way = isPinLink ? 'pin' : 'signin';
    if (resetToken) go(isPinLink ? '/portal' : '/');
    setScreen(way); setError(''); setSent(false); setTwoStep(null); setPassword('');
  }

  const labelCaps = 'text-caption font-semibold uppercase tracking-[0.06em]';
  const newPassword = screen === 'change' || screen === 'reset';

  // Decorative motion only. Pauses while the tab is hidden so the photograph and
  // light layer do not run in the background. Has no effect on sign-in.
  const [pageHidden, setPageHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  useEffect(() => {
    const onVis = () => setPageHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const headline = <>Homes worth staying in.<br />Numbers worth trusting.</>;

  return (
    <div
      data-hidden={pageHidden ? 'true' : 'false'}
      className="conts-login flex-1 min-h-[100dvh] lg:h-[100dvh] grid grid-cols-1 max-lg:grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,1.55fr)_minmax(420px,0.62fr)]"
    >
      {/* Hero. Photograph and light are decorative and clipped to this panel only.
          Drop a photograph at public/brand/login-hero.webp; without one the blueprint
          grid carries the panel, so a clean install never shows a broken image. */}
      <div className="login-hero bg-blueprint relative overflow-hidden h-[236px] sm:h-[288px] lg:h-auto">
        <div aria-hidden className="login-photo absolute inset-[-3%] bg-[url(/brand/login-hero.webp)] bg-cover bg-center" />
        <div aria-hidden className="login-light absolute inset-[-20%] pointer-events-none" />
        <div aria-hidden className="login-scrim absolute inset-0 pointer-events-none" />
        <div aria-hidden className="hidden lg:block absolute inset-[26px] border border-solid border-[rgba(200,164,106,0.24)] pointer-events-none" />

        {/* Desktop composition */}
        <div className="relative hidden lg:flex h-full box-border py-[52px] px-[64px] flex-col justify-between gap-9">
          <div className="login-in login-in-1"><Logo variant="full" size="lg" onDark brand={brand} /></div>

          <div className="login-in login-in-2 flex flex-col gap-[26px] max-w-[620px]">
            <div className="login-rule h-px w-[72px] bg-gold" />
            {/* Display type for the public hero only; the in-app scale stops at 26. */}
            <h2 className="login-display m-0 text-[64px] leading-[1.02] text-white text-pretty">{headline}</h2>
          </div>

          <div className="login-in login-in-3 flex items-end justify-between gap-8 flex-wrap">
            <span className="text-heading text-white text-pretty max-w-[420px]">
              Short-term rental management for owners, units, reservations and owner payouts.
            </span>
            <span className={`${labelCaps} text-[var(--color-text-on-dark-muted)]`}>KUALA LUMPUR · PETALING JAYA</span>
          </div>
        </div>

        {/* Phone and tablet: compact image header, same wording */}
        <div className="relative lg:hidden h-full box-border px-5 pt-6 pb-11 sm:px-10 flex flex-col justify-between">
          <div className="login-in login-in-1"><Logo variant="full" size="sm" onDark brand={brand} /></div>
          <div className="login-in login-in-2 flex flex-col gap-3">
            <div className="login-rule h-px w-12 bg-gold" />
            <h2 className="login-display m-0 text-[30px] sm:text-[38px] leading-[1.06] text-white text-pretty">{headline}</h2>
          </div>
        </div>
      </div>

      {/* Form side. Steady: a single opacity fade that never blocks input. */}
      <div className="login-panel relative -mt-6 lg:mt-0 rounded-t-[20px] lg:rounded-none pt-8 px-5 pb-8 sm:pt-12 sm:px-14 sm:pb-10 flex flex-col justify-between gap-8 lg:overflow-y-auto">
        <img aria-hidden alt="" src="/brand/mark-gold.png" className="login-watermark" />
        <div className="flex items-center justify-end gap-2">
          <span className="flex items-center gap-2 text-caption text-faint">
            <Icon name="Lock" size="sm" />
            <span>Secure sign-in</span>
          </span>
        </div>

        <form ref={form} onSubmit={submit} className="login-form login-in login-in-form w-full max-w-[344px] self-center flex flex-col gap-8">
          {(screen === 'signin' || screen === 'pin') && !ownerDoor && (
            <Segmented label="Sign in as" value={screen} onChange={pickDoor}
              options={[{ key: 'signin', label: 'Office' }, { key: 'pin', label: 'Worker' }]}
              className="w-full box-border [&>button]:flex-1 [&>button]:justify-center [&>button]:h-10" />
          )}

          <div className="flex flex-col gap-2.5">
            <span className={`${labelCaps} text-gold-ink`}>{c.eyebrow}</span>
            <h1 className="login-display m-0 text-headline leading-[1.15]">{c.heading}</h1>
            {c.sub && <div className="text-copy text-muted-ink text-pretty">{c.sub}</div>}
          </div>

          {error && <div role="alert" className="[border-left:2px_solid_var(--color-critical-line)] bg-critical-bg py-3 px-3.5 text-meta text-danger">{error}</div>}
          {sent && <div className="[border-left:2px_solid_var(--color-success-line)] bg-success-bg py-3 px-3.5 text-meta text-success">Reset link sent. It expires in 60 minutes.</div>}

          <div className="flex flex-col gap-5 empty:hidden">
            {screen === 'code' && (
              <>
                {useBackup
                  ? <Field label="Backup code" required autoFocus value={code} autoComplete="one-time-code" maxLength={11}
                      onChange={e => setCode(e.target.value.trim())} placeholder="xxxxx-xxxxx"
                      style={{ letterSpacing: '0.2em', fontVariantNumeric: 'tabular-nums' }} />
                  : <CodeInput required autoFocus value={code} onChange={setCode} />}
                {!twoStep?.backupOnly && (
                  <Button type="button" variant="tertiary" size="md" className="self-start" style={{ paddingInline: 0 }}
                    onClick={() => { setUseBackup(b => !b); setCode(''); setError(''); }}>
                    {useBackup ? 'Use the code from my app' : 'I do not have my phone: use a backup code'}
                  </Button>
                )}
              </>
            )}

            {screen === 'pin' && (
              <EmployeeIdInput required value={empNo} onChange={setEmpNo} />
            )}

            {screen === 'pin' && (
              // Above the PIN: the sixth digit signs in, so the choice has to come first.
              <label className="flex items-center gap-2 min-h-10 cursor-pointer text-meta text-muted-ink">
                <input type="checkbox" checked={pinRemember} onChange={e => setPinRemember(e.target.checked)} className="accent-success w-4 h-4" />
                Keep me signed in
              </label>
            )}

            {screen !== 'change' && screen !== 'reset' && screen !== 'code' && screen !== 'pin' && (
              <Field label="Email" type="email" required autoComplete="email" value={email}
                onChange={e => setEmail(e.target.value)} placeholder="you@theconts.com" />
            )}

            {screen === 'reset' && link.status === 'checking' && (
              <div className="text-meta text-muted-ink">Checking your link…</div>
            )}

            {pinEntry ? (
              // The sixth digit signs in when the employee ID is there, so a phone held in one hand needs no extra tap.
              <PinInput label={isChoosingPin ? 'New PIN' : 'PIN'} required autoComplete={isChoosingPin ? 'new-password' : 'current-password'}
                value={password}
                onChange={pin => {
                  setPassword(pin);
                  if (screen === 'pin' && pin.length === 6 && empNo && !busy) requestAnimationFrame(() => form.current?.requestSubmit());
                }} />
            ) : screen !== 'forgot' && screen !== 'code' && isLinkOpen && (
              <PasswordField label={newPassword ? 'New password' : 'Password'} required
                autoComplete={newPassword ? 'new-password' : 'current-password'}
                value={password} onChange={e => setPassword(e.target.value)}
                placeholder={newPassword ? 'New password' : 'Enter password'} />
            )}

            {newPassword && isLinkOpen && (
              <div className="flex flex-col gap-2 p-4 border border-solid border-line rounded-control bg-page">
                {policy.map(p => (
                  <div key={p.label} className="flex items-center gap-2 text-meta">
                    <span className={`inline-flex ${p.ok ? 'text-success' : 'text-muted-ink'}`}><Icon name={p.ok ? 'CircleCheck' : 'Circle'} size="sm" style={{ width: 13, height: 13 }} /></span>
                    <span className={p.ok ? 'text-ink' : 'text-muted-ink'}>{p.label}</span>
                  </div>
                ))}
              </div>
            )}

            {screen === 'signin' && (
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 min-h-10 cursor-pointer text-meta text-muted-ink">
                  <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="accent-success w-4 h-4" />
                  Keep me signed in
                </label>
                <Button type="button" variant="tertiary" size="md" style={{ paddingInline: 8, marginRight: -8 }}
                  onClick={() => { setScreen('forgot'); setError(''); setPassword(''); }}>
                  Forgot password?
                </Button>
              </div>
            )}
          </div>

          {screen === 'reset' && link.status === 'invalid' ? (
            <Button key="password-link" type="button" variant="primary" size="touch" className="login-submit" style={{ width: '100%' }}
              onClick={() => { go('/'); setScreen('forgot'); setError(''); setPassword(''); }}>
              Request a new link
            </Button>
          ) : screen === 'reset' && link.status === 'pinExpired' ? (
            <Button key="pin-link" type="button" variant="primary" size="touch" className="login-submit" style={{ width: '100%' }}
              onClick={() => { backToSignIn(); setPinHelp(true); }}>
              Get a new link
            </Button>
          ) : isLinkOpen ? (
            <Button key="submit" type="submit" variant="primary" size="touch" loading={busy} className="login-submit" style={{ width: '100%' }}>
              {c.submit}
            </Button>
          ) : null}

          {screen === 'pin' && (
            <Button type="button" variant="tertiary" size="touch" className="self-center" icon={<Icon name="CircleHelp" size="sm" />}
              aria-haspopup="dialog" onClick={() => setPinHelp(true)}>
              Forgot your PIN?
            </Button>
          )}

          {forceChangePassword && (
            <Button type="button" variant="tertiary" size="touch" className="self-center" onClick={() => { void logout(); }}>
              Sign out
            </Button>
          )}

          {screen !== 'signin' && screen !== 'pin' && !forceChangePassword && (
            <Button type="button" variant="tertiary" size={isPinLink ? 'touch' : 'md'} className="self-center" onClick={backToSignIn}>
              Back to sign in
            </Button>
          )}
        </form>
        <PinHelpSheet open={pinHelp} onClose={() => setPinHelp(false)} supportPhone={supportPhone} employeeNo={empNo} />

        <div className="flex items-center justify-between gap-4 flex-wrap text-caption text-faint">
          <span>The Conts Sdn Bhd · 202301027399</span>
          <a href="https://houzs-it.github.io/houzs-mobile/privacy/conts-erp.html" target="_blank" rel="noopener noreferrer" className="underline">Privacy policy</a>
          <span>{supportPhone}</span>
        </div>
      </div>
    </div>
  );
}
