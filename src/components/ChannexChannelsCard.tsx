import { useState } from 'react';
import { Card } from './Card';
import { Button } from './Button';
import { StatusBadge } from './StatusBadge';
import { Drawer } from './Dialog';
import { useConfirm } from './ConfirmDialog';
import { Field } from './Field';
import AirbnbListingPicker from './AirbnbListingPicker';
import BuildingHotelConnect, { type BuildingChannelUnit } from './BuildingHotelConnect';
import { useApi } from '../lib/useApi';
import { api, notifyFailure } from '../lib/api';
import { useToast } from './Toast';
import { date } from '../lib/format';
import { cx } from '../lib/design-tokens';
import { CloseButton } from './CloseButton';

type Ota = 'airbnb' | 'booking_com' | 'agoda';
const OTA_LABEL: Record<Ota, string> = { airbnb: 'Airbnb', booking_com: 'Booking.com', agoda: 'Agoda' };
interface Connection { id: string; ota: Ota; externalId: string; room: string | null; rate: string | null; title: string | null; connectedAt: string }
interface Room { id: string; title: string; rates: { id: string; title: string; maxPersons: number | null; pricing: string; readonly: boolean }[] }

/** A unit's link to Channex: set it up as a Channex listing, then connect Airbnb, Booking.com and Agoda
 *  from here through Channex's Channel API. */
export default function ChannexChannelsCard({ unitId, linked, canManage, onChanged, buildingId, buildingName }: {
  unitId: string; linked: boolean; canManage: boolean; onChanged: () => void; buildingId?: string; buildingName?: string;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirmDialog, ask] = useConfirm();
  const [confirming, setConfirming] = useState(false);
  const [connecting, setConnecting] = useState<null | 'booking_com' | 'agoda' | { airbnbChannelId: string }>(null);
  const conns = useApi<{ data: Connection[] }>(linked ? `/units/${unitId}/channels` : null);
  const connected = conns.data?.data ?? [];
  const has = (o: Ota) => connected.some(c => c.ota === o);
  // Since migration 0128 a unit is set up inside its building's Channex listing, and Booking.com / Agoda are connected
  // for the building (one hotel, each unit one of its rooms). A unit set up before that keeps its own listing and the
  // one-unit connection below.
  const building = useApi<{ channexListing: boolean; units: BuildingChannelUnit[] }>(linked && buildingId ? `/properties/${buildingId}/channels` : null);
  const inBuildingListing = !!building.data?.units.find(x => x.id === unitId)?.setUp;

  async function setUp() {
    setBusy(true);
    try {
      const r = await api.post<{ availabilitySent: boolean }>(`/units/${unitId}/channex-setup`, {});
      building.reload();
      setConfirming(false);
      toast(r.availabilitySent
        ? { tone: 'success', title: 'Set up in Channex.', body: 'The listing exists with its open dates and prices. Next, connect a channel.' }
        : { tone: 'warning', title: 'Set up in Channex, dates not sent yet.', body: 'The listing exists, but the open dates did not go through yet. They are retried automatically.' });
      onChanged();
    } catch (e) { notifyFailure(e); } finally { setBusy(false); }
  }

  async function connectAirbnb() {
    setBusy(true);
    try {
      const r = await api.post<{ url?: string; channelId?: string }>(`/units/${unitId}/channels/airbnb-link`, {});
      if (r.channelId) setConnecting({ airbnbChannelId: r.channelId });
      else if (r.url) window.location.href = r.url;
    } catch (e) { notifyFailure(e); } finally { setBusy(false); }
  }

  async function disconnect(c: Connection) {
    // vocab-ok: c.ota is a code field holding the channel key, not a word on screen
    const ok = await ask({ title: `Disconnect ${OTA_LABEL[c.ota]} from this unit?`, body: `Prices and open dates stop being sent to ${OTA_LABEL[c.ota]} for this unit. Reservations already received stay in Conts. You can connect it again later.`, confirmLabel: `Disconnect ${OTA_LABEL[c.ota]}`, danger: true });
    if (ok === null) return;
    try {
      await api.del(`/units/${unitId}/channels/${c.id}`);
      // vocab-ok: c.ota is a code field holding the channel key, not a word on screen
      toast({ tone: 'success', title: `${OTA_LABEL[c.ota]} disconnected.`, body: 'Prices and open dates are no longer sent to it for this unit.' });
      conns.reload();
      building.reload();
      onChanged();
    } catch (e) { notifyFailure(e); }
  }

  const done = (ota: Ota) => {
    setConnecting(null);
    // vocab-ok: ota is a code variable holding the channel key, not a word on screen
    toast({ tone: 'success', title: `${OTA_LABEL[ota]} connected.`, body: 'Prices and open dates are now sent to it, and its existing reservations are being brought in.' });
    conns.reload();
    building.reload();
    onChanged();
  };

  return (
    <Card>
      {confirmDialog}
      <div className="pt-[18px] px-[22px] pb-[14px] flex items-center justify-between gap-3">
        <span className="text-heading font-semibold">Channels</span>
        <StatusBadge tone={linked ? 'success' : 'neutral'} label={linked ? 'Set up for channels' : 'Not set up for channels'} />
      </div>
      <div className="px-[22px] pb-[18px] flex flex-col gap-3 text-[13px] text-muted-ink">
        {linked ? (
          <>
            {connected.length === 0
              ? <span>In Channex, but not connected to any channel yet.</span>
              : connected.map(c => (
                <div key={c.id} className="flex items-center justify-between gap-3 py-2 [border-top:1px_solid_var(--color-line-soft)]">
                  <span className="flex flex-col gap-0.5">
                    <span className="text-copy font-semibold text-ink">{OTA_LABEL[c.ota]}</span>
                    <span className="text-[12px]">{c.ota === 'airbnb' ? c.title : [c.title, c.room, c.rate].filter(Boolean).join(' · ')} · since {date(c.connectedAt)}</span>
                  </span>
                  {canManage && <button onClick={() => void disconnect(c)} className="bg-transparent border-none cursor-pointer text-[12px] text-muted-ink hover:text-ink">Disconnect</button>}
                </div>
              ))}
            {canManage && (
              <div className="flex gap-2 flex-wrap">
                {!has('airbnb') && <Button size="sm" variant="secondary" loading={busy} onClick={() => void connectAirbnb()}>Connect Airbnb</Button>}
                {!has('booking_com') && <Button size="sm" variant="secondary" onClick={() => setConnecting('booking_com')}>Connect Booking.com</Button>}
                {!has('agoda') && <Button size="sm" variant="secondary" onClick={() => setConnecting('agoda')}>Connect Agoda</Button>}
              </div>
            )}
          </>
        ) : confirming ? (
          <>
            <span className="text-ink">This adds the unit to {buildingName ? `${buildingName}'s` : "its building's"} listing in Channex (the building's first unit creates it; billed as a vacation rental), sends its open dates and prices, and then lets you connect channels.</span>
            <div className="flex gap-2.5">
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
              <Button size="sm" variant="primary" loading={busy} onClick={() => void setUp()}>Set up now</Button>
            </div>
          </>
        ) : (
          <>
            <span>Not linked to Channex, so nothing is sent to or received from Airbnb, Booking.com and Agoda for this unit.</span>
            {canManage && <div><Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>Set up in Channex</Button></div>}
          </>
        )}
      </div>

      <Drawer open={!!connecting} onClose={() => setConnecting(null)} width={560}>
        <div className="flex items-center justify-between px-6 pt-[18px] pb-3">
          <h2 className="m-0 text-title font-semibold">Connect {connecting === 'booking_com' ? 'Booking.com' : connecting === 'agoda' ? 'Agoda' : 'Airbnb'}</h2>
          <CloseButton onClick={() => setConnecting(null)} />
        </div>
        <div className="px-6 pb-6 overflow-y-auto grow">
          {(connecting === 'booking_com' || connecting === 'agoda') && (inBuildingListing && buildingId && building.data
            ? <BuildingHotelConnect buildingId={buildingId} buildingName={buildingName ?? 'This building'} ota={connecting} units={building.data.units} currentUnitId={unitId}
                onDone={() => done(connecting)} onCancel={() => setConnecting(null)} />
            : <HotelConnect unitId={unitId} ota={connecting} onDone={() => done(connecting)} onCancel={() => setConnecting(null)} />)}
          {connecting && typeof connecting === 'object' && <AirbnbListingPicker unitId={unitId} channelId={connecting.airbnbChannelId} onDone={() => done('airbnb')} onCancel={() => setConnecting(null)} />}
        </div>
      </Drawer>
    </Card>
  );
}

/** Booking.com / Agoda: enter the Hotel ID, pick the room and rate this unit is sold as, connect. */
function HotelConnect({ unitId, ota, onDone, onCancel }: { unitId: string; ota: 'booking_com' | 'agoda'; onDone: () => void; onCancel: () => void }) {
  const [hotelId, setHotelId] = useState('');
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [pricingType, setPricingType] = useState('Standard');
  const [pick, setPick] = useState<{ room: Room; rate: Room['rates'][number] } | null>(null);
  const [busy, setBusy] = useState(false);
  const label = OTA_LABEL[ota];

  async function lookup() {
    setBusy(true); setRooms(null); setPick(null);
    try {
      const r = await api.post<{ pricingType: string; rooms: Room[] }>(`/units/${unitId}/channels/lookup`, { ota, hotelId: hotelId.trim() });
      setRooms(r.rooms); setPricingType(r.pricingType);
    } catch (e) { notifyFailure(e); } finally { setBusy(false); }
  }

  async function connect() {
    if (!pick) return;
    setBusy(true);
    try {
      await api.post(`/units/${unitId}/channels`, {
        ota, hotelId: hotelId.trim(), roomId: pick.room.id, roomTitle: pick.room.title, rateId: pick.rate.id, rateTitle: pick.rate.title,
        occupancy: pick.rate.maxPersons ?? undefined, pricingType: pick.rate.pricing || pricingType, readonly: pick.rate.readonly,
      });
      onDone();
    } catch (e) { notifyFailure(e); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-col gap-4">
      <span className="text-[13px] text-muted-ink">In the {label} extranet, choose Channex as your channel manager first. Then enter its {label} Hotel ID here.</span>
      <div className="flex items-end gap-2.5">
        <div className="grow"><Field label={`${label} Hotel ID`} inputMode="numeric" value={hotelId} onChange={e => setHotelId(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 5868189" /></div>
        <Button /* vocab-ok: Booking.com and Agoda call what a unit is sold as a room on this linking screen */ size="sm" variant="secondary" loading={busy && !rooms} disabled={hotelId.length < 3} disabledReason="Enter the Hotel ID" onClick={() => void lookup()}>Find rooms</Button>
      </div>
      {rooms && (rooms.length === 0
        // vocab-ok: Booking.com and Agoda call what a unit is sold as a room on this linking screen
        ? <span className="text-[13px]">{label} returned no rooms for this Hotel ID.</span>
        : (
          <div className="flex flex-col gap-2">
            <span className="text-[12px] font-medium text-muted-ink">Pick the room and rate this unit is sold as</span>
            {rooms.flatMap(room => room.rates.map(rate => {
              const on = pick?.room.id === room.id && pick.rate.id === rate.id;
              return (
                <label key={`${room.id}-${rate.id}`} className={cx('flex items-start gap-3 p-3 border border-solid rounded-card cursor-pointer', on ? 'border-gold bg-gold-tint' : 'border-line')}>
                  <input type="radio" name="hotel-rate" checked={on} onChange={() => setPick({ room, rate })} className="mt-1" />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-copy font-semibold">{room.title}</span>
                    <span className="text-[12px] text-muted-ink">{rate.title}{rate.maxPersons ? ` · up to ${rate.maxPersons} ${rate.maxPersons === 1 ? 'guest' : 'guests'}` : ''}</span>
                  </span>
                </label>
              );
            }))}
          </div>
        ))}
      <div className="flex justify-end gap-2.5">
        <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button /* vocab-ok: Booking.com and Agoda call what a unit is sold as a room on this linking screen */ size="sm" variant="primary" disabled={!pick} disabledReason="Find the rooms and pick one" loading={busy && !!rooms} onClick={() => void connect()}>Connect {label}</Button>
      </div>
    </div>
  );
}
