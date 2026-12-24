import type { SupabaseClient as SupabaseClientGeneric } from '@supabase/supabase-js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = SupabaseClientGeneric<any, any, any>;

const GEOCODE_BASE = 'https://maps.googleapis.com/maps/api/geocode/json';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface GeocodeHit extends LatLng {
  formattedAddress: string | null;
  locationType: string | null;
}

export function normalizeAddress(raw: string | null | undefined): string {
  return (raw ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function composeAddress(parts: {
  address1?: string | null;
  address2?: string | null;
  postcode?: string | null;
  state?: string | null;
  country?: string | null;
}): string {
  return [parts.address1, parts.address2, parts.postcode, parts.state, parts.country]
    .map((p) => (p ?? '').trim())
    .filter((p) => p !== '')
    .join(', ');
}

export function buildGeocodeUrl(address: string, apiKey: string): string {
  return `${GEOCODE_BASE}?address=${encodeURIComponent(address)}&region=my&components=country:MY&key=${apiKey}`;
}

interface GeocodeBody {
  status?: string;
  results?: Array<{
    formatted_address?: string;
    geometry?: {
      location?: { lat?: number; lng?: number };
      location_type?: string;
    };
  }>;
}

export function parseGeocode(body: GeocodeBody): GeocodeHit | null {
  if (body.status !== 'OK' || !body.results?.length) return null;
  const top = body.results[0];
  const loc = top.geometry?.location;
  const lat = Number(loc?.lat);
  const lng = Number(loc?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  return {
    lat,
    lng,
    formattedAddress: top.formatted_address ?? null,
    locationType: top.geometry?.location_type ?? null,
  };
}

export async function geocodeAddressCached(
  sb: SupabaseClient,
  env: { GOOGLE_MAPS_API_KEY?: string },
  rawAddress: string | null | undefined,
): Promise<GeocodeHit | null> {
  const raw = (rawAddress ?? '').trim();
  const key = normalizeAddress(raw);
  if (key === '') return null;

  try {
    const { data } = await sb
      .from('geocode_cache')
      .select('lat, lng, formatted_address, location_type')
      .eq('normalized_address', key)
      .maybeSingle();
    if (data) {
      const r = data as Record<string, unknown>;
      const lat = Number(r.lat);
      const lng = Number(r.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return {
          lat,
          lng,
          formattedAddress: (r.formattedAddress ?? r.formatted_address ?? null) as string | null,
          locationType: (r.locationType ?? r.location_type ?? null) as string | null,
        };
      }
    }
  } catch { /* cache read is best-effort; fall through to a live geocode */ }

  const apiKey = env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return null;

  let hit: GeocodeHit | null = null;
  try {
    const resp = await fetch(buildGeocodeUrl(raw, apiKey), { signal: AbortSignal.timeout(8_000) });
    if (!resp.ok) return null;
    hit = parseGeocode((await resp.json()) as GeocodeBody);
  } catch {
    return null;
  }
  if (!hit) return null;

  try {
    await sb.from('geocode_cache').upsert(
      {
        normalized_address: key,
        raw_address: raw,
        formatted_address: hit.formattedAddress,
        lat: hit.lat,
        lng: hit.lng,
        location_type: hit.locationType,
      },
      { onConflict: 'normalized_address', ignoreDuplicates: true },
    );
  } catch { /* a cache write failure must never fail the geocode itself */ }

  return hit;
}
