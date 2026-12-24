/* Renovation document flow (owner, 14 Oct 2026, "batch 4"; migration 0116): the quotation carries the
   customer + property block, and converting it stamps the sales order the way a renovation-mode SO is
   stamped since migration 0112 (address, building, unit, property, room list, each line's room).
   Downstream (DO, SI, PO, GR) is copied by the 0116 triggers. Field list:
   docs/superpowers/plans/2026-10-14-reno-doc-flow-fields.md.

   Every read and write here first checks the columns exist, so an engine deployed before 0116 is
   applied keeps working with the quotation as it was. */

import type { RenoDb } from './renovation-db';
import type { DeliveryAddress } from './renovation-convert-check';
import { bedroomsAsTyped, cleanRoomName, roomsWithLineRooms, soAddressFromSite } from '../shared/renovation-property';

export interface QuoteProperty {
  siteAddress: string;
  propertyType: string;
  layoutLabel: string;
  bedrooms: number | null;
  bedroomsText: string;
  bathrooms: number | null;
  builtUpSqft: number | null;
  landAreaSqft: number | null;
  landSize: string;
  /* What else a sales order asks for (mig 0234). */
  salespersonId: string;
  state: string;
  city: string;
  postcode: string;
  country: string;
  salesLocation: string;
}

export const EMPTY_QUOTE_PROPERTY: QuoteProperty = {
  siteAddress: '', propertyType: '', layoutLabel: '', bedrooms: null, bedroomsText: '', bathrooms: null, builtUpSqft: null, landAreaSqft: null, landSize: '',
  salespersonId: '', state: '', city: '', postcode: '', country: '', salesLocation: '',
};

/* Columns never disappear once a migration is in, so a true answer is kept for the isolate's life. */
const known = { quote: false, so: false, bedroomsText: false };

/** Migration 0116 (quotation property columns) is in this database. */
export async function quotePropertyReady(db: RenoDb): Promise<boolean> {
  if (known.quote) return true;
  const r = (await db.q<{ ok: boolean }>(
    `select exists (select 1 from information_schema.columns
                     where table_schema = 'scm' and table_name = 'reno_quotation_revisions' and column_name = 'built_up_sqft') as ok`,
  )).at(0);
  known.quote = r?.ok === true;
  return known.quote;
}

/** Migration 0112 (the SO's property and room columns) is in this database. */
async function soPropertyReady(db: RenoDb): Promise<boolean> {
  if (known.so) return true;
  const r = (await db.q<{ ok: boolean }>(
    `select (exists (select 1 from information_schema.columns
                      where table_schema = 'scm' and table_name = 'mfg_sales_orders' and column_name = 'room_sections')
             and exists (select 1 from information_schema.columns
                      where table_schema = 'scm' and table_name = 'mfg_sales_order_items' and column_name = 'room')) as ok`,
  )).at(0);
  known.so = r?.ok === true;
  return known.so;
}

async function bedroomsTextReady(db: RenoDb): Promise<boolean> {
  if (known.bedroomsText) return true;
  const found = (await db.q<{ ok: boolean }>(
    `select count(*) = 2 as ok from information_schema.columns
      where table_schema = 'scm' and table_name in ('reno_quotation_revisions', 'mfg_sales_orders') and column_name = 'bedrooms_text'`,
  )).at(0);
  known.bedroomsText = found?.ok === true;
  return known.bedroomsText;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

export async function readRevisionProperty(db: RenoDb, revisionId: string): Promise<QuoteProperty> {
  if (!(await quotePropertyReady(db))) return { ...EMPTY_QUOTE_PROPERTY };
  const r = (await db.q<Record<string, unknown>>(
    `select site_address, property_type, layout_label, bedrooms, to_jsonb(reno_quotation_revisions)->>'bedrooms_text' as bedrooms_text, bathrooms, built_up_sqft::float8 as built_up_sqft,
            land_area_sqft::float8 as land_area_sqft, land_size, salesperson_id::text as salesperson_id, customer_state, city, postcode, customer_country, sales_location
       from scm.reno_quotation_revisions where id = $1`,
    [revisionId],
  )).at(0);
  if (!r) return { ...EMPTY_QUOTE_PROPERTY };
  return {
    siteAddress: String(r.site_address ?? ''), propertyType: String(r.property_type ?? ''), layoutLabel: String(r.layout_label ?? ''),
    bedrooms: num(r.bedrooms), bedroomsText: String(r.bedrooms_text ?? ''), bathrooms: num(r.bathrooms), builtUpSqft: num(r.built_up_sqft),
    landAreaSqft: num(r.land_area_sqft), landSize: String(r.land_size ?? ''),
    salespersonId: String(r.salesperson_id ?? ''), state: String(r.customer_state ?? ''), city: String(r.city ?? ''), postcode: String(r.postcode ?? ''),
    country: String(r.customer_country ?? ''), salesLocation: String(r.sales_location ?? ''),
  };
}

export async function writeRevisionProperty(db: RenoDb, revisionId: string, p: Partial<QuoteProperty>): Promise<void> {
  if (!(await quotePropertyReady(db))) return;
  const v = { ...EMPTY_QUOTE_PROPERTY, ...p };
  await db.q(
    `update scm.reno_quotation_revisions set site_address = $2, property_type = $3, layout_label = $4, bedrooms = $5::int, bathrooms = $6::int,
        built_up_sqft = $7::numeric, land_area_sqft = $8::numeric, land_size = nullif($9, ''), salesperson_id = nullif($10, '')::uuid,
        customer_state = nullif($11, ''), city = nullif($12, ''), postcode = nullif($13, ''), customer_country = nullif($14, ''), sales_location = nullif($15, '') where id = $1`,
    [revisionId, v.siteAddress, v.propertyType, v.layoutLabel, v.bedrooms, v.bathrooms, v.builtUpSqft, v.landAreaSqft, v.landSize,
      v.salespersonId, v.state, v.city, v.postcode, v.country, v.salesLocation],
  );
  if (await bedroomsTextReady(db)) {
    await db.q(`update scm.reno_quotation_revisions set bedrooms_text = nullif($2, '') where id = $1`, [revisionId, bedroomsAsTyped(v.bedrooms, v.bedroomsText)]);
  }
}

export interface ProjectParty extends QuoteProperty {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  building: string;
  unitNo: string;
}

/** A renovation project's customer + property, or null (no project, not renovation, or before 0112). */
export async function readProjectParty(db: RenoDb, projectId: number | null, companyId: number): Promise<ProjectParty | null> {
  if (projectId == null) return null;
  const hasProperty = await soPropertyReady(db);
  const r = (await db.q<Record<string, unknown>>(
    `select customer_name, customer_phone, customer_email, site_address, building, unit_no
            ${hasProperty ? ', property_type, layout_label, bedrooms, to_jsonb(projects)->>\'bedrooms_text\' as bedrooms_text, bathrooms, built_up_sqft::float8 as built_up_sqft, land_area_sqft::float8 as land_area_sqft, land_size' : ''}
       from public.projects where id = $1 and company_id = $2 and project_kind = 'renovation'`,
    [projectId, companyId],
  )).at(0);
  if (!r) return null;
  const s = (v: unknown) => (v == null ? '' : String(v));
  return {
    ...EMPTY_QUOTE_PROPERTY,
    customerName: s(r.customer_name), customerPhone: s(r.customer_phone), customerEmail: s(r.customer_email),
    siteAddress: s(r.site_address), building: s(r.building), unitNo: s(r.unit_no),
    propertyType: s(r.property_type), layoutLabel: s(r.layout_label), bedrooms: num(r.bedrooms), bedroomsText: bedroomsAsTyped(num(r.bedrooms), r.bedrooms_text), bathrooms: num(r.bathrooms),
    builtUpSqft: num(r.built_up_sqft), landAreaSqft: num(r.land_area_sqft), landSize: s(r.land_size),
  };
}

type PartyFields = Partial<ProjectParty>;

/** The project's typed address (migration 0115). Read through to_jsonb so a database without those columns answers
    blanks instead of failing. */
async function projectAddress(db: RenoDb, projectId: number | null, companyId: number): Promise<DeliveryAddress> {
  const saved = projectId == null ? undefined : (await db.q<Record<keyof DeliveryAddress, string | null>>(
    `select to_jsonb(p)->>'address1' as address1, to_jsonb(p)->>'address2' as address2, to_jsonb(p)->>'state' as state, to_jsonb(p)->>'city' as city,
            to_jsonb(p)->>'postcode' as postcode, to_jsonb(p)->>'country' as country from public.projects p where p.id = $1 and p.company_id = $2`,
    [projectId, companyId],
  )).at(0);
  const textOf = (part: keyof DeliveryAddress) => (saved?.[part] ?? '').trim();
  return {
    address1: textOf('address1'), address2: textOf('address2'), state: textOf('state'), city: textOf('city'), postcode: textOf('postcode'), country: textOf('country'),
  };
}

/** Fill every blank party field of a quotation header from its project (a typed value always stays). Pure. */
export function fillBlanksFromProject<T extends PartyFields>(header: T, project: ProjectParty | null): T {
  if (!project) return header;
  const out = { ...header } as Record<string, unknown>;
  for (const k of Object.keys(project) as Array<keyof ProjectParty>) {
    const cur = out[k];
    const blank = cur === undefined || cur === null || (typeof cur === 'string' && cur.trim() === '');
    if (blank && project[k] !== null && project[k] !== '') out[k] = project[k];
  }
  return out as T;
}

interface ContractSection { heading: string; soItemId?: string | null; lines: Array<{ kind: string; room: string; soItemId?: string | null }> }

/** The room list and each SO line's room for a contract's sections: a line's own room, else its section heading. Pure. */
export function contractRooms(sections: readonly ContractSection[]): { roomSections: string[]; itemRooms: Array<{ id: string; room: string }> } {
  const itemRooms: Array<{ id: string; room: string }> = [];
  const lineRooms: string[] = [];
  for (const s of sections) {
    if (s.soItemId) itemRooms.push({ id: s.soItemId, room: cleanRoomName(s.heading) });
    for (const l of s.lines) {
      if (!l.soItemId) continue;
      const room = cleanRoomName(l.room) || cleanRoomName(s.heading);
      itemRooms.push({ id: l.soItemId, room });
      lineRooms.push(room);
    }
  }
  return { roomSections: roomsWithLineRooms(sections.map((s) => s.heading), lineRooms), itemRooms };
}

export async function contractAddress(
  db: RenoDb,
  quote: { projectId: number | null; companyId: number; property: QuoteProperty },
  typedOnConvert: Partial<DeliveryAddress> = {},
): Promise<DeliveryAddress> {
  const project = await readProjectParty(db, quote.projectId, quote.companyId);
  const fromProject = await projectAddress(db, quote.projectId, quote.companyId);
  const siteAddress = quote.property.siteAddress.trim() || (project?.siteAddress.trim() ?? '');
  /* When the site address is the project's own, its two typed address lines are used as they are: re-splitting the
     one-text address put the postcode, city and state into line 2 (owner run, 24 Oct 2026). */
  const isProjectSite = project !== null && siteAddress === project.siteAddress.trim() && fromProject.address1 !== '';
  const lines = isProjectSite ? fromProject : soAddressFromSite(siteAddress);
  const firstFilled = (...candidates: Array<string | undefined>) => candidates.map((candidate) => (candidate ?? '').trim()).find(Boolean) ?? '';
  return {
    address1: firstFilled(typedOnConvert.address1, lines.address1),
    address2: firstFilled(typedOnConvert.address2, lines.address2),
    state: firstFilled(typedOnConvert.state, quote.property.state, fromProject.state),
    city: firstFilled(typedOnConvert.city, quote.property.city, fromProject.city),
    postcode: firstFilled(typedOnConvert.postcode, quote.property.postcode, fromProject.postcode),
    country: firstFilled(typedOnConvert.country, quote.property.country, fromProject.country),
  };
}

/** Converting a quotation: stamp the new contract SO with the quotation's site address and property (its project's
    where the quotation left one blank), building, unit, room list and each line's room. */
export async function stampContractFromQuotation(
  db: RenoDb,
  docNo: string,
  q: { projectId: number | null; companyId: number; building: string; unitNo: string; property: QuoteProperty; address: DeliveryAddress; sections: readonly ContractSection[] },
): Promise<void> {
  const project = await readProjectParty(db, q.projectId, q.companyId);
  const p = fillBlanksFromProject({ ...q.property, building: q.building, unitNo: q.unitNo }, project);
  /* What the quotation holds goes first; blanks stay for the project below. */
  const qp = q.property;
  await db.q(
    `update scm.mfg_sales_orders set salesperson_id = coalesce(nullif($2, '')::uuid, salesperson_id), customer_state = coalesce(nullif($3, ''), customer_state),
        city = coalesce(nullif($4, ''), city), postcode = coalesce(nullif($5, ''), postcode), customer_country = coalesce(nullif($6, ''), customer_country),
        sales_location = coalesce(nullif($7, ''), sales_location), address1 = $8, address2 = $9 where doc_no = $1`,
    [docNo, qp.salespersonId, q.address.state, q.address.city, q.address.postcode, q.address.country, qp.salesLocation, q.address.address1, q.address.address2],
  );
  /* The project's other shared fields the quotation may not carry (salesperson, structured address, sales location):
     a converted SO came out with no salesperson though its project had one (owner run, 1 Nov 2026). Blanks only. */
  if (q.projectId != null) {
    await db.q(
      `update scm.mfg_sales_orders o set salesperson_id = coalesce(o.salesperson_id, p.salesperson_staff_id),
          email = coalesce(nullif(o.email, ''), nullif(p.customer_email, '')),
          customer_state = coalesce(nullif(o.customer_state, ''), nullif(p.state, '')), city = coalesce(nullif(o.city, ''), nullif(p.city, '')),
          postcode = coalesce(nullif(o.postcode, ''), nullif(p.postcode, '')),
          customer_country = coalesce(nullif(o.customer_country, ''), nullif(p.country, '')),
          sales_location = coalesce(nullif(o.sales_location, ''), nullif(p.sales_location, ''))
         from public.projects p where o.doc_no = $1 and p.id = $2 and p.company_id = $3`,
      [docNo, q.projectId, q.companyId],
    );
  }
  if (!(await soPropertyReady(db))) return;
  const rooms = contractRooms(q.sections);
  await db.q(
    `update scm.mfg_sales_orders set building = $2, unit_no = $3, property_type = $4, layout_label = $5, bedrooms = $6::int, bathrooms = $7::int,
        built_up_sqft = $8::numeric, room_sections = $9::text::jsonb, land_area_sqft = $10::numeric, land_size = nullif($11, '') where doc_no = $1`,
    [docNo, p.building || null, p.unitNo || null, p.propertyType || null, p.layoutLabel || null, p.bedrooms ?? null, p.bathrooms ?? null,
      p.builtUpSqft ?? null, JSON.stringify(rooms.roomSections), p.landAreaSqft ?? null, p.landSize ?? ''],
  );
  if (await bedroomsTextReady(db)) {
    await db.q(`update scm.mfg_sales_orders set bedrooms_text = nullif($2, '') where doc_no = $1`, [docNo, bedroomsAsTyped(p.bedrooms, p.bedroomsText)]);
  }
  if (rooms.itemRooms.length) {
    await db.q(
      `update scm.mfg_sales_order_items i set room = nullif(x.room, '')
         from jsonb_to_recordset($2::text::jsonb) as x(id uuid, room text) where i.id = x.id and i.doc_no = $1`,
      [docNo, JSON.stringify(rooms.itemRooms)],
    );
  }
}
