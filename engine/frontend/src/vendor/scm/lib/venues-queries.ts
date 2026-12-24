import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/client';
import { writeFailed, writeFailedAs } from './mutation-error';

export type VenueRow = {
  id: string;
  name: string;
  address: string | null;
  state: string | null;
  active: boolean;
  created_at: string;
  origin: VenueOrigin;
  warehouseId: string | null;
};

export type VenueOrigin = 'PROJECT' | 'SHOWROOM';

export type AutoVenue = {
  venueId: string | null;
  venueName: string | null;
  projectName: string | null;
  projectId: number | null;
  source: 'PMS' | 'SHOWROOM' | null;
  showroomName: string | null;
};

export type NewVenue = {
  name: string;
  address?: string | null;
  active?: boolean;
};

type ProjectVenueRow = {
  id: number | string;
  name: string;
  state: string | null;
  notes: string | null;
  active: number | boolean;
  origin?: VenueOrigin;
  warehouseId?: string | null;
};

function mapVenue(r: ProjectVenueRow): VenueRow {
  return {
    id: String(r.id),
    name: r.name,
    address: r.notes ?? null,
    state: r.state ?? null,
    active: r.active === 1 || r.active === true,
    created_at: '',
    origin: r.origin ?? 'PROJECT',
    warehouseId: r.warehouseId ?? null,
  };
}

export function useVenues(_opts?: { includeInactive?: boolean }) {
  return useQuery({
    queryKey: ['venues'],
    queryFn: () =>
      api
        .get<{ data: ProjectVenueRow[] }>('/api/projects/venues?includeShowrooms=1')
        .then((r) => (r.data ?? []).map(mapVenue)),
    staleTime: 60_000,
  });
}

export function useCreateVenue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewVenue) =>
      api.post<{ id: number; name: string; state: string | null }>(
        '/api/projects/venues',
        { name: body.name, notes: body.address ?? null },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['venues'] }),
    onError: writeFailedAs('Venue not created'),
  });
}

export function useUpdateVenue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name, address }: Partial<NewVenue> & { id: string }) =>
      api.patch<{ ok: true }>(`/api/projects/venues/${id}`, {
        ...(name !== undefined ? { name } : {}),
        ...(address !== undefined ? { notes: address } : {}),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['venues'] }),
    onError: writeFailed,
  });
}

export function useDeactivateVenue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<{ ok: true }>(`/api/projects/venues/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['venues'] }),
    onError: writeFailedAs('Venue not deactivated'),
  });
}
