import { describe, it, expect } from 'vitest';
import {
  loadingOrder,
  rollupDeliveryStatus,
  rollupLabel,
  compareRackLabels,
  formatRacksCompact,
  fmtM3,
  DO_RUNG,
} from './packing-list-model';
import { packingListsPath } from './packing-list-queries';
import { DO_STATUSES } from '../../shared/do-shipped-states';

const stop = (stop_no: number, do_id: string | null, do_status: string | null) =>
  ({ stop_no, do_id, do_status });

describe('loadingOrder — the sheet is the reverse of the route', () => {
  it('puts the LAST delivery first, because it is loaded deepest', () => {
    const out = loadingOrder([stop(1, 'a', null), stop(2, 'b', null), stop(3, 'c', null)]);
    expect(out.map((s) => s.load_no)).toEqual([1, 2, 3]);
    expect(out.map((s) => s.stop.stop_no)).toEqual([3, 2, 1]);
    expect(out[0].stop.stop_no).toBe(3);
    expect(out[0].stop.stop_no).not.toBe(1);
  });

  it('sorts into delivery order first, so an out-of-order input still reverses correctly', () => {
    const out = loadingOrder([stop(3, 'c', null), stop(1, 'a', null), stop(2, 'b', null)]);
    expect(out.map((s) => s.stop.stop_no)).toEqual([3, 2, 1]);
  });

  it('does not mutate the caller — the screen still shows delivery order', () => {
    const rows = [stop(1, 'a', null), stop(2, 'b', null)];
    loadingOrder(rows);
    expect(rows.map((r) => r.stop_no)).toEqual([1, 2]);
  });

  it('is total: one stop, and none at all', () => {
    expect(loadingOrder([stop(7, 'a', null)])).toEqual([{ load_no: 1, stop: stop(7, 'a', null) }]);
    expect(loadingOrder([])).toEqual([]);
  });
});

describe('rollupDeliveryStatus — the owner ladder over the member delivery orders', () => {
  it('names the furthest rung reached and counts how many got there', () => {
    const r = rollupDeliveryStatus([
      stop(1, 'a', 'DISPATCHED'),
      stop(2, 'b', 'DISPATCHED'),
      stop(3, 'c', 'LOADED'),
    ]);
    expect(rollupLabel(r)).toBe('Loaded 2/3');
  });

  it('uses the owner words, not the enum keys', () => {
    expect(rollupLabel(rollupDeliveryStatus([stop(1, 'a', 'LOADED')]))).toBe('Confirmed 1/1');
    expect(rollupLabel(rollupDeliveryStatus([stop(1, 'a', 'IN_TRANSIT')]))).toBe('In Transit 1/1');
    expect(rollupLabel(rollupDeliveryStatus([stop(1, 'a', 'DELIVERED')]))).toBe('Delivered 1/1');
    expect(rollupLabel(rollupDeliveryStatus([stop(1, 'a', 'SIGNED')]))).toBe('Delivered 1/1');
    expect(rollupLabel(rollupDeliveryStatus([stop(1, 'a', 'INVOICED')]))).toBe('Delivered 1/1');
  });

  it('counts ONE delivery order once, even when it is on two stops', () => {
    const r = rollupDeliveryStatus([stop(1, 'a', 'LOADED'), stop(2, 'a', 'LOADED')]);
    expect(r).toEqual({ label: 'Confirmed', reached: 1, total: 1, cancelled: 0 });
  });

  it('REFUSES over nothing rather than printing a confident zero', () => {
    expect(rollupDeliveryStatus([])).toBeNull();
    expect(rollupDeliveryStatus([stop(1, 'a', null)])).toBeNull();
    expect(rollupLabel(null)).toBeNull();
  });

  it('keeps cancelled delivery orders out of the ladder, and says how many there were', () => {
    const r = rollupDeliveryStatus([stop(1, 'a', 'CANCELLED'), stop(2, 'b', 'LOADED')]);
    expect(r).toEqual({ label: 'Confirmed', reached: 1, total: 1, cancelled: 1 });
    expect(rollupDeliveryStatus([stop(1, 'a', 'CANCELLED')])).toBeNull();
  });

  it('leaves an unrecognised status out of BOTH halves of the fraction', () => {
    const r = rollupDeliveryStatus([stop(1, 'a', 'COMPLETED'), stop(2, 'b', 'LOADED')]);
    expect(r).toEqual({ label: 'Confirmed', reached: 1, total: 1, cancelled: 0 });
  });

  it('names only statuses scm.do_status actually defines', () => {
    for (const key of DO_RUNG.keys()) expect(DO_STATUSES as readonly string[]).toContain(key);
  });
});

describe('racks', () => {
  it('sorts numerically, so Rack 3 comes before Rack 20', () => {
    expect(['Rack 20', 'Rack 3'].sort(compareRackLabels)).toEqual(['Rack 3', 'Rack 20']);
  });

  it('prints the word once and dedupes', () => {
    expect(formatRacksCompact(['Rack 4', 'Rack 3', 'Rack 4'])).toBe('Rack 3, 4');
    expect(formatRacksCompact(['19'])).toBe('Rack 19');
  });

  it('answers empty when nothing resolved, so the caller prints a dash', () => {
    expect(formatRacksCompact([])).toBe('');
    expect(formatRacksCompact([null, undefined, '  '])).toBe('');
  });
});

describe('fmtM3', () => {
  it('converts milli-m3 to two decimals', () => {
    expect(fmtM3(3400)).toBe('3.40 m³');
  });

  it('is NULL when nothing carried a figure — never "0.00 m³"', () => {
    expect(fmtM3(null)).toBeNull();
    expect(fmtM3(undefined)).toBeNull();
    expect(fmtM3(0)).toBe('0.00 m³');
  });
});

describe('packingListsPath', () => {
  it('asks for the day, and narrows to a depot only when one is picked', () => {
    expect(packingListsPath('2026-08-26', null)).toBe('/trips/packing?date=2026-08-26');
    expect(packingListsPath('2026-08-26', 'wh-1')).toBe('/trips/packing?date=2026-08-26&warehouseId=wh-1');
  });
});
