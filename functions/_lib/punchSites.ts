import { z } from 'zod';

export interface PunchSite { id: string; name: string; lat: number | null; lng: number | null; radiusM: number | null; isActive: boolean }
export interface PunchSiteRow { id: string; name: string; latitude: number | null; longitude: number | null; punch_radius_m: number | null; punch_site_active: boolean }
export const SITE_COLS = 'id, name, latitude, longitude, punch_radius_m, punch_site_active';
export const toSite = (r: PunchSiteRow): PunchSite => ({ id: r.id, name: r.name, lat: r.latitude, lng: r.longitude, radiusM: r.punch_radius_m, isActive: r.punch_site_active });

export const RADIUS_MIN = 20;
export const RADIUS_MAX = 5000;
export const NOT_MIGRATED_SITES = 'Punch sites need a database update (migration 0469) that has not been applied yet.';

export const activeInput = z.object({ isActive: z.boolean({ error: 'Say whether the building is a punch site.' }) });

export const radiusInput = z.object({
  radiusM: z.number({ error: 'Enter the radius in metres.' }).int('Radius is a whole number of metres.')
    .min(RADIUS_MIN, `Radius is at least ${RADIUS_MIN} m.`).max(RADIUS_MAX, `Radius is at most ${RADIUS_MAX} m.`).nullable(),
});

export const mapLink = (lat: number, lng: number): string => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
