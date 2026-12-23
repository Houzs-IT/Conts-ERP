import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../../components/Button';
import { SectionCard } from '../../components/Card';
import { useApi } from '../../lib/useApi';
import { useSession } from '../../lib/session';
import { mayRun } from '../../lib/areaAccess';
import { relative } from '../../lib/format';
import { phone as formatPhone, whatsappHref } from '../../lib/phone';
import { refreshNavCounts } from '../../lib/navBadges';
import { AccessModal, type AccessTarget } from './AccessModal';
import { accessTargetOf, departmentsOf } from './employeeAccess';
import type { PinRequest } from '../../../functions/_lib/pinRequests';

export function PinRequestsCard({ reloadKey }: { reloadKey: number }): ReactElement {
  const { user } = useSession();
  const { data: response, reload } = useApi<{ data: PinRequest[] }>(mayRun(user, 'operations') ? '/employees/pin-requests' : null);
  const [resetting, setResetting] = useState<AccessTarget | null>(null);
  const waiting = response?.data ?? [];

  function refresh(): void {
    reload();
    void refreshNavCounts();
  }
  useEffect(() => { if (reloadKey) refresh(); }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {waiting.length > 0 && (
        <SectionCard title={`Waiting for a new PIN (${waiting.length})`} note="They forgot their PIN and have no email saved, or cannot open it.">
          <ul className="m-0 p-0 list-none">
            {waiting.map(request => <PinRequestRow key={request.userId} request={request} onReset={() => setResetting(accessTargetOf(request))} />)}
          </ul>
        </SectionCard>
      )}
      {/* Outside the card: the list empties as soon as the PIN is made, and the PIN is shown only once. */}
      {resetting && <AccessModal target={resetting} onClose={() => setResetting(null)} onDone={refresh} />}
    </>
  );
}

function PinRequestRow({ request, onReset }: { request: PinRequest; onReset: () => void }): ReactElement {
  const asked = relative(request.requestedAt);
  return (
    <li className="flex flex-col gap-2 py-3 last:pb-0 [border-top:1px_solid_var(--color-line-soft)] md:grid md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_auto] md:items-center md:gap-3">
      <div className="min-w-0">
        <span className="block text-copy font-semibold [overflow-wrap:anywhere]">{request.name}</span>
        <span className="text-meta text-muted-ink">{[request.employeeId, departmentsOf(request)].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="min-w-0 text-meta text-muted-ink">
        <span className="block">Asked {asked.charAt(0).toLowerCase() + asked.slice(1)}</span>
        {whatsappHref(request.phone)
          ? <span>Phone saved: {formatPhone(request.phone)}</span>
          : <span className="font-medium text-warning">No phone saved. Give it in person.</span>}
      </div>
      <Button size="sm" variant="secondary" className="w-full md:w-auto" onClick={onReset}>Reset PIN</Button>
    </li>
  );
}
