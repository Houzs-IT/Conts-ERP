import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { api, errorMessage } from '../lib/api';

interface Consent { app: string; clientName: string; unverifiedAppName?: string; appVerified?: boolean; warning?: string | null; redirectHost: string; user: { name: string; email: string }; allowed: boolean; refusal: string | null }

/**
 * /dream-crafter-ai-connect?request=... : the "Allow?" screen Claude or ChatGPT sends a person to when they add the
 * Dream Crafter AI Connector (the supply chain engine's connector, engine/backend/src/conts/mcp). Shown after sign-in,
 * without the app's menu, on desktop and phone. The servers decide everything (functions/api/supply-chain/mcp-consent.ts
 * and the engine); this shows the question, sends the answer, then returns the browser to the AI app.
 */
export default function DreamCrafterAiConnectPage() {
  const id = new URLSearchParams(window.location.search).get('request') ?? '';
  const [data, setData] = useState<Consent | null>(null);
  const [error, setError] = useState<string | null>(id ? null : 'This link is incomplete. Start again from the AI app.');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    let live = true;
    api.post<Consent>('/supply-chain/mcp-consent', { request: id, decision: 'describe' })
      .then(d => { if (live) setData(d); })
      .catch(e => { if (live) setError(errorMessage(e, 'This connect request could not load. Start again from the AI app.')); });
    return () => { live = false; };
  }, [id]);

  const decide = async (decision: 'allow' | 'deny') => {
    setBusy(true);
    try {
      const r = await api.post<{ redirect: string }>('/supply-chain/mcp-consent', { request: id, decision });
      window.location.assign(r.redirect);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const point = (icon: string, strong: string, rest: string) => (
    <li className="flex gap-2.5 items-start">
      <span className="mt-0.5 text-success"><Icon name={icon} size="sm" /></span>
      <span><b className="text-ink">{strong}</b> {rest}</span>
    </li>
  );

  return (
    <main className="min-h-screen bg-page box-border flex items-start justify-center px-4 py-10 sm:py-16">
      <div className="w-full max-w-[480px] bg-card border border-solid border-line rounded-card p-5 sm:p-8 flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-control bg-primary text-on-primary flex items-center justify-center flex-none"><Icon name="Bot" /></span>
          <span className="text-copy font-semibold text-ink">Dream Crafter ERP · AI Connector</span>
        </div>

        {error && <div role="alert" className="rounded-control border border-solid border-danger-line bg-danger-bg text-danger text-copy p-3">{error}</div>}
        {!error && !data && <p className="m-0 text-copy text-muted-ink">Loading…</p>}

        {data && !data.allowed && (
          <>
            <h1 className="m-0 text-[18px] font-semibold text-ink">This account cannot connect Dream Crafter ERP</h1>
            <p className="m-0 text-copy text-muted-ink">Signed in as <b className="text-ink">{data.user.name}</b>. {data.refusal}</p>
            <Button variant="secondary" size="touch" onClick={() => void decide('deny')} disabled={busy} disabledReason="Sending">Back to {data.app}</Button>
          </>
        )}

        {data?.allowed && (
          <>
            <h1 className="m-0 text-[18px] font-semibold text-ink">{data.app} wants to use Dream Crafter ERP as you</h1>
            <p className="m-0 text-copy text-muted-ink">Signed in as <b className="text-ink">{data.user.name}</b></p>
            {/* Security review 12: the app is named by its return address; the name it registered with is anyone's to set. */}
            {data.unverifiedAppName && <p className="m-0 text-meta text-muted-ink">Unverified app name: {data.unverifiedAppName}</p>}
            {(data.warning || data.appVerified === false) && (
              <p role="alert" className="m-0 rounded-md border border-danger/40 bg-danger/5 p-3 text-copy text-danger">
                {data.warning ?? 'This is not an app we recognise. Do not allow it unless IT told you to.'}
              </p>
            )}
            <ul className="m-0 p-0 list-none flex flex-col gap-3 text-copy text-muted-ink">
              {point('Check', 'Changes only when you confirm.', 'It can look up projects, quotations, orders, invoices and their files. It changes something only after you confirm that change in the chat, and only where your administrator has switched changes on. High-risk changes (money, deleting, approving, sending outside) are never made from the chat: you approve each one yourself on the AI actions page in Dream Crafter ERP. It can never change accounts, sign-in, roles or bank details.')}
              {point('Check', 'Only what you can see.', 'The same supply chain screens and figures your own login opens, nothing more. If your access changes, the connection follows within the hour.')}
              {point('Check', 'Recorded.', 'Every lookup is recorded with your name.')}
              {point('Info', 'Sent to the AI app.', `What it reads is sent to ${data.app} to answer you. Remove the connector in ${data.app} to stop it.`)}
            </ul>
            <div className="flex flex-wrap gap-3">
              <Button variant="primary" size="touch" className="flex-1" onClick={() => void decide('allow')} disabled={busy} disabledReason="Sending">Allow</Button>
              <Button variant="secondary" size="touch" className="flex-1" onClick={() => void decide('deny')} disabled={busy} disabledReason="Sending">Cancel</Button>
            </div>
            {data.redirectHost && <p className="m-0 text-meta text-muted-ink">You will return to {data.redirectHost}.</p>}
          </>
        )}
      </div>
    </main>
  );
}
