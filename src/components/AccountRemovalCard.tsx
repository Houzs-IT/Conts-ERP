import { useState } from 'react';
import { Card, CardHeader } from './Card';
import { Button } from './Button';
import { useConfirm } from './ConfirmDialog';
import { useApi } from '../lib/useApi';
import { api } from '../lib/api';
import { date } from '../lib/format';
import { sentDay } from '../lib/accountRemovalDay';
import { STRINGS, usePortalDates, usePortalLang } from '../lib/portalI18n';

const FIELD_ROLES = ['housekeeper', 'technician', 'renovator'];

/** My account > Request account removal. Field staff read it in their portal's language; the office reads English. */
export default function AccountRemovalCard({ role }: { role: string }) {
  const field = FIELD_ROLES.includes(role);
  const lang = usePortalLang();
  const { day } = usePortalDates();
  const t = STRINGS[field ? lang : 'en'].removal;
  const { data } = useApi<{ sentAt: string | null }>('/account/removal-request');
  const [confirmDialog, ask] = useConfirm();
  const [sentNow, setSentNow] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const sentAt = sentNow ?? data?.sentAt ?? null;

  async function request() {
    const body = [t.who, t.removes, t.records].join(' ');
    if (await ask({ title: t.title, body, confirmLabel: t.confirm, cancelLabel: t.keep }) === null) return;
    setBusy(true);
    setFailed(false);
    try {
      setSentNow((await api.post<{ sentAt: string }>('/account/removal-request')).sentAt);
    } catch {
      setFailed(true);
    } finally { setBusy(false); }
  }

  return (
    <Card>
      {confirmDialog}
      <CardHeader title={t.title} />
      <div className="px-5 pb-5 flex flex-col gap-3" lang={field ? lang : 'en'}>
        <p role="status" className="m-0 text-copy text-muted-ink">
          {sentAt ? t.sent(field ? day(sentDay(sentAt)) : date(sentAt)) : t.lead}
        </p>
        {failed && <p role="alert" className="m-0 text-copy text-danger">{t.failed}</p>}
        {!sentAt && <div><Button variant="secondary" size="sm" loading={busy} onClick={() => void request()}>{t.title}</Button></div>}
      </div>
    </Card>
  );
}
