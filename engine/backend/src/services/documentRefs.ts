import type { Env } from "../types";

export type DocumentRef = {
  refNo: string;
  series: string;
  deptCode: string;
  typeCode: string;
  yymm: string;
  seq: number;
  entityType: string;
  entityId: string;
  status: "ACTIVE" | "VOID";
  createdBy: number | null;
  createdAt: string;
  voidedBy: number | null;
  voidedAt: string | null;
  voidReason: string | null;
};

const MYT_OFFSET_MS = 8 * 3_600_000;
export function yymmFor(nowMs = Date.now()): string {
  const d = new Date(nowMs + MYT_OFFSET_MS);
  const yy = String(d.getUTCFullYear() % 100).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${yy}${mm}`;
}

const CODE_RE = /^[A-Z]{2,4}$/;
export function normaliseCode(v: unknown): string | null {
  const s = String(v ?? "").trim().toUpperCase();
  return CODE_RE.test(s) ? s : null;
}

export const REF_NO_RE = /^([A-Z]{2,4})-([A-Z]{2,4})-(\d{4})-(\d{4})$/;
export function formatRefNo(deptCode: string, typeCode: string, yymm: string, seq: number): string {
  return `${deptCode}-${typeCode}-${yymm}-${String(seq).padStart(4, "0")}`;
}

const MAX_ATTEMPTS = 8;

function isMissingFunction(msg: string): boolean {
  return /no such function|does not exist|near "\."|syntax error/i.test(msg);
}
function isUniqueViolation(msg: string): boolean {
  return /unique|duplicate key|23505/i.test(msg);
}

async function seriesFloor(env: Env, series: string): Promise<number> {
  // company-scope: a global registry keyed by (department, type, month); numbers are company-wide by design.
  const row = await env.DB.prepare("SELECT MAX(seq) AS m FROM document_refs WHERE series = ?")
    .bind(series)
    .first<{ m?: number | null }>();
  const m = Number(row?.m ?? 0);
  return Number.isFinite(m) && m > 0 ? m : 0;
}

export async function claimFromCounter(env: Env, series: string, floor: number): Promise<number | null> {
  try {
    // company-scope: the counter is the same company-wide authority the SCM document numbers use (mig 0316).
    const row = await env.DB.prepare("SELECT scm.next_doc_no_n(?, ?) AS n")
      .bind(series, floor)
      .first<{ n?: number | null }>();
    const n = Number(row?.n);
    if (!Number.isFinite(n) || n < 1) {
      throw new Error(`next_doc_no_n(${series}, ${floor}) returned no usable number`);
    }
    return n;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (isMissingFunction(msg)) return null;
    throw e;
  }
}

function isMissingRelation(msg: string): boolean {
  return /no such table|does not exist|42P01/i.test(msg);
}

export type NextRefPreview = {
  series: string;
  deptCode: string;
  typeCode: string;
  yymm: string;
  seq: number;
  refNo: string;
};

export async function peekNextRefNo(env: Env, input: { deptCode: string; typeCode: string; now?: number }): Promise<NextRefPreview> {
  const deptCode = normaliseCode(input.deptCode);
  const typeCode = normaliseCode(input.typeCode);
  if (!deptCode || !typeCode) throw new Error("peekNextRefNo: codes must be 2–4 letters");
  const yymm = yymmFor(input.now ?? Date.now());
  const series = `${deptCode}-${typeCode}-${yymm}`;
  let seq = (await seriesFloor(env, series)) + 1;
  try {
    // company-scope: the counter is the same company-wide authority the SCM document numbers use (mig 0316); a read, nothing claimed.
    const row = await env.DB.prepare("SELECT next_n FROM scm.doc_number_counters WHERE series = ?")
      .bind(series)
      .first<{ next_n?: number | null }>();
    const n = Number(row?.next_n);
    if (Number.isFinite(n) && n > seq) seq = n;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!isMissingRelation(msg)) throw e;
  }
  return { series, deptCode, typeCode, yymm, seq, refNo: formatRefNo(deptCode, typeCode, yymm, seq) };
}

export type MintInput = {
  deptCode: string;
  typeCode: string;
  entityType: string;
  entityId: string;
  createdBy: number | null;
  now?: number;
};

export async function mintDocumentRef(env: Env, input: MintInput): Promise<DocumentRef> {
  const deptCode = normaliseCode(input.deptCode);
  const typeCode = normaliseCode(input.typeCode);
  if (!deptCode) throw new Error("Department code must be 2–4 letters");
  if (!typeCode) throw new Error("Document type code must be 2–4 letters");
  const existing = await findRefForEntity(env, input.entityType, input.entityId);
  if (existing) return existing;

  const now = input.now ?? Date.now();
  const yymm = yymmFor(now);
  const series = `${deptCode}-${typeCode}-${yymm}`;
  const createdAt = new Date(now).toISOString();
  let lastError: unknown = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const floor = await seriesFloor(env, series);
    const seq = (await claimFromCounter(env, series, floor)) ?? floor + 1;
    const refNo = formatRefNo(deptCode, typeCode, yymm, seq);
    try {
      // company-scope: global registry insert; the number is company-wide by design.
      await env.DB.prepare(
        `INSERT INTO document_refs
           (ref_no, series, dept_code, type_code, yymm, seq, entity_type, entity_id, status, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      )
        .bind(refNo, series, deptCode, typeCode, yymm, seq, input.entityType, input.entityId, input.createdBy, createdAt)
        .run();
      return {
        refNo,
        series,
        deptCode,
        typeCode,
        yymm,
        seq,
        entityType: input.entityType,
        entityId: input.entityId,
        status: "ACTIVE",
        createdBy: input.createdBy,
        createdAt,
        voidedBy: null,
        voidedAt: null,
        voidReason: null,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      lastError = e;
      if (isUniqueViolation(msg)) continue;
      throw e;
    }
  }
  throw new Error(
    `Could not mint a reference number for ${series} after ${MAX_ATTEMPTS} attempts: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

type Row = {
  ref_no?: string; refNo?: string;
  series?: string;
  dept_code?: string; deptCode?: string;
  type_code?: string; typeCode?: string;
  yymm?: string;
  seq?: number;
  entity_type?: string; entityType?: string;
  entity_id?: string; entityId?: string;
  status?: string;
  created_by?: number | null; createdBy?: number | null;
  created_at?: string; createdAt?: string;
  voided_by?: number | null; voidedBy?: number | null;
  voided_at?: string | null; voidedAt?: string | null;
  void_reason?: string | null; voidReason?: string | null;
};

function toRef(r: Row): DocumentRef {
  return {
    refNo: r.refNo ?? r.ref_no ?? "",
    series: r.series ?? "",
    deptCode: r.deptCode ?? r.dept_code ?? "",
    typeCode: r.typeCode ?? r.type_code ?? "",
    yymm: r.yymm ?? "",
    seq: Number(r.seq ?? 0),
    entityType: r.entityType ?? r.entity_type ?? "",
    entityId: r.entityId ?? r.entity_id ?? "",
    status: (r.status === "VOID" ? "VOID" : "ACTIVE"),
    createdBy: r.createdBy ?? r.created_by ?? null,
    createdAt: r.createdAt ?? r.created_at ?? "",
    voidedBy: r.voidedBy ?? r.voided_by ?? null,
    voidedAt: r.voidedAt ?? r.voided_at ?? null,
    voidReason: r.voidReason ?? r.void_reason ?? null,
  };
}

export async function findRef(env: Env, refNo: string): Promise<DocumentRef | null> {
  const key = String(refNo).trim().toUpperCase();
  if (!REF_NO_RE.test(key)) return null;
  // company-scope: global registry lookup by primary key.
  const row = await env.DB.prepare("SELECT * FROM document_refs WHERE ref_no = ?")
    .bind(key)
    .first<Row>();
  return row ? toRef(row) : null;
}

export async function findRefForEntity(env: Env, entityType: string, entityId: string): Promise<DocumentRef | null> {
  // company-scope: global registry lookup by the record it indexes.
  const row = await env.DB.prepare(
    "SELECT * FROM document_refs WHERE entity_type = ? AND entity_id = ?",
  )
    .bind(entityType, entityId)
    .first<Row>();
  return row ? toRef(row) : null;
}

export async function voidDocumentRef(
  env: Env,
  refNo: string,
  by: number | null,
  reason: string,
  now = Date.now(),
): Promise<DocumentRef | null> {
  const current = await findRef(env, refNo);
  if (!current) return null;
  if (current.status === "VOID") return current;
  const voidedAt = new Date(now).toISOString();
  // company-scope: global registry update by primary key.
  await env.DB.prepare(
    "UPDATE document_refs SET status = 'VOID', voided_by = ?, voided_at = ?, void_reason = ? WHERE ref_no = ?",
  )
    .bind(by, voidedAt, reason.trim() || null, current.refNo)
    .run();
  return { ...current, status: "VOID", voidedBy: by, voidedAt, voidReason: reason.trim() || null };
}

export type DocumentType = {
  code: string;
  label: string;
  attachmentRequired: boolean;
  isActive: boolean;
};

export async function listDocumentTypes(env: Env, includeInactive = false): Promise<DocumentType[]> {
  // company-scope: a global policy table (one row per document type), not per company.
  const res = await env.DB.prepare(
    `SELECT code, label, attachment_required, is_active FROM document_types${includeInactive ? "" : " WHERE is_active = 1"} ORDER BY code`,
  ).all<{ code: string; label: string; attachment_required?: number; attachmentRequired?: number; is_active?: number; isActive?: number }>();
  return res.results.map((r) => ({
    code: r.code,
    label: r.label,
    attachmentRequired: (r.attachmentRequired ?? r.attachment_required ?? 0) === 1,
    isActive: (r.isActive ?? r.is_active ?? 1) === 1,
  }));
}

export async function getDocumentType(env: Env, code: string): Promise<DocumentType | null> {
  const key = normaliseCode(code);
  if (!key) return null;
  const all = await listDocumentTypes(env, true);
  return all.find((t) => t.code === key) ?? null;
}
