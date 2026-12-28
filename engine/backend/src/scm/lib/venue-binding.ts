import { canonicalizeVenue } from './canonical-venue';

export type VenueSource = 'PMS' | 'SHOWROOM' | 'MANUAL';

export type PmsCandidate = {
  projectId: number;
  projectName: string | null;
  venue: string;
  startDate: string | null;
  endDate: string | null;
};

export type ShowroomCandidate = {
  warehouseId: string;
  warehouseName: string;
  venueName: string | null;
};

export type VenueBinding = {
  venueName: string | null;
  projectId: number | null;
  projectName: string | null;
  source: VenueSource | null;
  showroomWarehouseId: string | null;
};

const NOTHING: VenueBinding = {
  venueName: null,
  projectId: null,
  projectName: null,
  source: null,
  showroomWarehouseId: null,
};

function clean(v: string | null | undefined): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || null;
}

function periodContains(c: PmsCandidate, date: string): boolean {
  if (!c.startDate) return false;
  if (c.startDate > date) return false;
  if (c.endDate && c.endDate < date) return false;
  return true;
}

function compareCandidates(a: PmsCandidate, b: PmsCandidate): number {
  if (a.startDate !== b.startDate) return (a.startDate ?? '') > (b.startDate ?? '') ? -1 : 1;
  const aOpen = !a.endDate;
  const bOpen = !b.endDate;
  if (aOpen !== bOpen) return aOpen ? 1 : -1;
  if (!aOpen && !bOpen && a.endDate !== b.endDate) {
    return (a.endDate as string) < (b.endDate as string) ? -1 : 1;
  }
  return a.projectId - b.projectId;
}

/**
 * THE resolver. Pure — no I/O, no clock, no DB. Every input is passed in, so the
 * rule that decides commission attribution is testable without a database.
 *
 * @param soDate The ORDER's date (`YYYY-MM-DD`, MYT), NOT today's. A backdated
 *   order must resolve against the fair that was running on the day it was
 *   written, or last month's orders re-attribute to this month's exhibition.
 * @param pmsCandidates Every project the rep is PIC/Sales-Attending on. Filtered
 *   and ranked HERE, not in SQL, so the tie-break is covered by tests.
 * @param showroom The showroom the rep is parked under, or null.
 */
export function resolveVenueBinding(input: {
  soDate: string;
  pmsCandidates: PmsCandidate[];
  showroom: ShowroomCandidate | null;
}): VenueBinding {
  const soDate = clean(input.soDate);
  if (!soDate) return NOTHING;

  const inPeriod = input.pmsCandidates
    .filter((c) => clean(c.venue) && periodContains(c, soDate))
    .sort(compareCandidates);
  const winner = inPeriod[0];
  if (winner) {
    return {
      venueName: canonicalizeVenue(clean(winner.venue)),
      projectId: winner.projectId,
      projectName: clean(winner.projectName),
      source: 'PMS',
      showroomWarehouseId: null,
    };
  }

  const showroomVenue = clean(input.showroom?.venueName);
  if (input.showroom && showroomVenue) {
    return {
      venueName: canonicalizeVenue(showroomVenue),
      projectId: null,
      projectName: null,
      source: 'SHOWROOM',
      showroomWarehouseId: input.showroom.warehouseId,
    };
  }

  return NOTHING;
}

/**
 * May an automatic re-resolve overwrite this SO's venue?
 *
 * NO once a human has picked one. The binding is a DEFAULT, not a lock: the
 * resolver proposes, the user disposes, and their choice must survive anything
 * that later re-runs the resolver over an existing order (an amendment, a
 * backfill, a re-scan). Every automated writer must gate on this — the marker
 * only protects the user if the callers actually ask.
 *
 * A NULL source is legacy/unknown provenance, NOT a human choice, so it stays
 * eligible. Nothing re-resolves an existing SO today; this is the guard that has
 * to already be in place when something does.
 */
export function canAutoResolveVenue(venueSource: string | null | undefined): boolean {
  return venueSource !== 'MANUAL';
}

export type VenueBindingDb = {
  prepare(sql: string): {
    bind(...vals: unknown[]): { all<T>(): Promise<{ results?: T[] }> };
  };
};

export type VenueBindingSb = {
  from(table: string): {
    select(cols: string): {
      eq(col: string, val: unknown): { maybeSingle(): PromiseLike<{ data: unknown }> };
    };
  };
};

export async function loadVenueBindingInputs(args: {
  db: VenueBindingDb;
  sb: VenueBindingSb | null;
  userId: number;
  staffId?: string | null;
}): Promise<{ pmsCandidates: PmsCandidate[]; showroom: ShowroomCandidate | null }> {
  const pmsCandidates = await loadPmsCandidates(args.db, args.userId);
  const showroom = args.sb && args.staffId
    ? await loadShowroom(args.sb, args.staffId)
    : null;
  return { pmsCandidates, showroom };
}

async function loadPmsCandidates(db: VenueBindingDb, userId: number): Promise<PmsCandidate[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT p.id AS id, p.name AS projectname, p.venue AS venue,
                p.start_date AS startdate, p.end_date AS enddate
           FROM projects p
          WHERE p.venue IS NOT NULL AND p.venue <> ''
            AND p.archived_at IS NULL
            AND lower(coalesce(p.status, '')) <> 'cancelled'
            AND (
              p.pic_id = ?
              OR EXISTS (
                SELECT 1 FROM project_sales_attendees psa
                  JOIN sales_reps sr ON sr.id = psa.sales_rep_id
                 WHERE psa.project_id = p.id AND sr.user_id = ?
              )
            )`,
      )
      .bind(userId, userId)
      .all<Record<string, unknown>>();
    return ((rows.results ?? []) as Array<Record<string, unknown>>)
      .map((r) => ({
        projectId: Number(r.id),
        projectName: (r.projectname as string | null) ?? null,
        venue: String(r.venue ?? ''),
        startDate: ((r.startdate ?? r.startDate ?? r.start_date) as string | null) ?? null,
        endDate: ((r.enddate ?? r.endDate ?? r.end_date) as string | null) ?? null,
      }))
      .filter((c) => Number.isFinite(c.projectId));
  } catch {
    return [];
  }
}

async function loadShowroom(
  sb: VenueBindingSb,
  staffId: string,
): Promise<ShowroomCandidate | null> {
  try {
    const { data: staffRow } = await sb
      .from('staff')
      .select('showroom_warehouse_id')
      .eq('id', staffId)
      .maybeSingle();
    const whId =
      ((staffRow as Record<string, unknown> | null)?.showroomWarehouseId ??
        (staffRow as Record<string, unknown> | null)?.showroom_warehouse_id) as
        | string
        | null
        | undefined;
    if (!whId) return null;
    const { data: whRow } = await sb
      .from('warehouses')
      .select('id, name, venue_name, is_showroom')
      .eq('id', whId)
      .maybeSingle();
    const wh = whRow as Record<string, unknown> | null;
    if (!wh) return null;
    const isShowroom = (wh.isShowroom ?? wh.is_showroom) as boolean | undefined;
    if (isShowroom !== true) return null;
    return {
      warehouseId: String(wh.id ?? whId),
      warehouseName: String(wh.name ?? ''),
      venueName: ((wh.venueName ?? wh.venue_name) as string | null) ?? null,
    };
  } catch {
    return null;
  }
}

export type HalfWrittenVenue =
  | { kind: 'notApplicable' }
  | { kind: 'resolved'; name: string }
  | { kind: 'unresolved' };

type VenueNameReader = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (k: string, v: unknown) => {
        maybeSingle: () => Promise<{ data: unknown; error: unknown }>;
      };
    };
  };
};

export async function venueNameForHalfWrittenPair(
  sb: VenueNameReader,
  venue: unknown,
  venueId: unknown,
): Promise<HalfWrittenVenue> {
  const nameEmpty = typeof venue === 'string' && !venue.trim();
  const idGiven = typeof venueId === 'string' && !!venueId.trim();
  if (!nameEmpty || !idGiven) return { kind: 'notApplicable' };
  const { data, error } = await sb.from('venues').select('name').eq('id', venueId).maybeSingle();
  if (error) return { kind: 'unresolved' };
  const name = (data as { name?: string } | null)?.name ?? null;
  return name && name.trim() ? { kind: 'resolved', name } : { kind: 'unresolved' };
}
