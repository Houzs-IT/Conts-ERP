import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { writeFailed } from './mutation-error';

export type RowMarkColour = 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'grey';

export const ROW_MARK_PALETTE: { token: RowMarkColour; label: string; tint: string; swatch: string }[] = [
  { token: 'red',    label: 'Red',    tint: '#fdeae8', swatch: '#e34b3f' },
  { token: 'orange', label: 'Orange', tint: '#fdefda', swatch: '#ef8a2b' },
  { token: 'yellow', label: 'Yellow', tint: '#fcf7d3', swatch: '#eccb2a' },
  { token: 'green',  label: 'Green',  tint: '#e7f4ea', swatch: '#3ea05a' },
  { token: 'cyan',   label: 'Cyan',   tint: '#e1f3f5', swatch: '#3bb3c0' },
  { token: 'blue',   label: 'Blue',   tint: '#e8effa', swatch: '#5b8fd6' },
  { token: 'purple', label: 'Purple', tint: '#efeafa', swatch: '#8f74c4' },
  { token: 'grey',   label: 'Grey',   tint: '#edeef0', swatch: '#9aa0a8' },
];

const TINT = new Map(ROW_MARK_PALETTE.map((p) => [p.token, p.tint]));

export function rowMarkTint(colour: string | null | undefined): string | undefined {
  return colour ? TINT.get(colour as RowMarkColour) : undefined;
}

type MarksResponse = { marks: { rowKey: string; colour: string }[] };

export function useDeliveryRowMarks() {
  return useQuery({
    queryKey: ['delivery-row-marks'],
    queryFn: () =>
      authedFetch<MarksResponse>('/delivery-planning-row-marks').then(
        (r) => new Map(r.marks.map((m) => [m.rowKey, m.colour])),
      ),
    staleTime: 30_000,
  });
}

export function useSetRowMark() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rowKey: string; colour: RowMarkColour }) =>
      authedFetch<{ ok: true }>('/delivery-planning-row-marks', { method: 'PUT', body: JSON.stringify(v) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-row-marks'] }),
    onError: writeFailed,
  });
}

export function useClearRowMark() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rowKey: string) =>
      authedFetch<{ ok: true }>(`/delivery-planning-row-marks/${encodeURIComponent(rowKey)}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-row-marks'] }),
    onError: writeFailed,
  });
}

export function useBulkSetRowMark() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rowKeys, colour }: { rowKeys: string[]; colour: RowMarkColour }) =>
      Promise.all(rowKeys.map((rowKey) =>
        authedFetch<{ ok: true }>('/delivery-planning-row-marks', { method: 'PUT', body: JSON.stringify({ rowKey, colour }) }),
      )),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-row-marks'] }),
    onError: writeFailed,
  });
}

export function useBulkClearRowMark() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rowKeys: string[]) =>
      Promise.all(rowKeys.map((rowKey) =>
        authedFetch<{ ok: true }>(`/delivery-planning-row-marks/${encodeURIComponent(rowKey)}`, { method: 'DELETE' }),
      )),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-row-marks'] }),
    onError: writeFailed,
  });
}
