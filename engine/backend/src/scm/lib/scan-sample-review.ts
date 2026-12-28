import type { SupabaseClient as SupabaseClientGeneric } from '@supabase/supabase-js';

type SupabaseClient = SupabaseClientGeneric<any, any, any>;

const SAMPLE_EXTRACTED = 'EXTRACTED';
const SAMPLE_ACCEPTED = 'ACCEPTED';
const SAMPLE_CORRECTED = 'CONFIRMED';

const NON_EDIT_ACTIONS = '("CREATE","UPDATE_STATUS")';

const SHELL_NAME = 'Scan — please complete';
const SHELL_PHONE = 'To be confirmed';

const OPERATOR_REASON = 'operator-confirmed';

export const CARRIED_NOT_INVERTED = Object.freeze([
  'remarks', 'location', 'locationMatch', 'slipDate', 'priceRmGuess',
  'installmentPlanMatch', 'onlineTypeMatch', 'totalRm', 'salesRep',
  'paymentMethod', 'images', 'payments',
]);

export type SoHeaderSnapshot = Record<string, unknown>;
export type SoItemSnapshot = Record<string, unknown>;

const SO_HEADER_COLS =
  'debtor_name, phone, emergency_contact_phone, address1, city, postcode, customer_state, ' +
  'customer_so_no, customer_type, building_type, payment_method, merchant_provider, ' +
  'approval_code, deposit_sen, customer_delivery_date';
const SO_ITEM_COLS = 'item_group, item_code, qty, unit_price_sen, variants, cancelled, line_no, created_at';

function col(row: Record<string, unknown> | null | undefined, snake: string): unknown {
  if (!row) return null;
  if (row[snake] !== undefined) return row[snake];
  const camel = snake.replace(/_([a-z])/g, (_m, ch: string) => ch.toUpperCase());
  return row[camel] === undefined ? null : row[camel];
}

const text = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
};
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

type OptionMatch = { value: string; confidence: number; reason: string };
type CodeMatch = { code: string; confidence: number; reason: string };
const optMatch = (v: unknown): OptionMatch | null => {
  const t = text(v);
  return t === null ? null : { value: t, confidence: 1, reason: OPERATOR_REASON };
};
const codeMatch = (v: unknown): CodeMatch | null => {
  const t = text(v);
  return t === null ? null : { code: t, confidence: 1, reason: OPERATOR_REASON };
};

function unprefixPhone(v: unknown): string | null {
  const t = text(v);
  if (t === null || t === SHELL_PHONE) return null;
  const compact = t.replace(/\s+/g, '');
  return compact.startsWith('+60') ? compact.slice(3) : compact;
}

function isSlipLine(it: SoItemSnapshot): boolean {
  if (String(col(it, 'item_group') ?? '').toLowerCase() === 'service') return false;
  if (col(it, 'cancelled') === true) return false;
  const v = col(it, 'variants');
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const rec = v as Record<string, unknown>;
    if (rec.freeGift != null || rec.freeItem != null) return false;
  }
  return true;
}

function variantsOf(it: SoItemSnapshot): Record<string, unknown> {
  const v = col(it, 'variants');
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

const upperCode = (v: unknown): string => (text(v) ?? '').toUpperCase();

export function alignSoLinesToSlip(
  slipLines: Array<Record<string, unknown>>,
  items: SoItemSnapshot[],
): Array<{ item: SoItemSnapshot; slip: Record<string, unknown> | null }> {
  const anchors: Array<[number, number]> = [];
  let cursor = 0;
  for (let ii = 0; ii < items.length; ii++) {
    const code = upperCode(col(items[ii], 'item_code'));
    if (!code) continue;
    for (let sj = cursor; sj < slipLines.length; sj++) {
      const sm = slipLines[sj]?.skuMatch as { code?: unknown } | null | undefined;
      if (upperCode(sm?.code) === code) {
        anchors.push([ii, sj]);
        cursor = sj + 1;
        break;
      }
    }
  }

  const out: Array<{ item: SoItemSnapshot; slip: Record<string, unknown> | null }> = [];
  let prevItem = -1;
  let prevSlip = -1;
  const fillGap = (itemEnd: number, slipEnd: number): void => {
    const gapItems = itemEnd - prevItem - 1;
    const gapSlip = slipEnd - prevSlip - 1;
    const sameShape = gapItems === gapSlip;
    for (let k = 0; k < gapItems; k++) {
      const item = items[prevItem + 1 + k];
      if (item === undefined) continue;
      out.push({ item, slip: sameShape ? (slipLines[prevSlip + 1 + k] ?? null) : null });
    }
  };
  for (const [ii, sj] of anchors) {
    fillGap(ii, sj);
    const anchored = items[ii];
    if (anchored !== undefined) out.push({ item: anchored, slip: slipLines[sj] ?? null });
    prevItem = ii;
    prevSlip = sj;
  }
  fillGap(items.length, slipLines.length);
  return out;
}

function blankSlipLine(): Record<string, unknown> {
  return {
    rawText: '',
    rawSpec: null,
    divanHeightInches: null,
    legHeightInches: null,
    gapInches: null,
    noLeg: false,
    seatHeightInches: null,
    qtyGuess: 1,
    priceRmGuess: null,
    skuMatch: null,
    fabricMatch: null,
    specialsMatch: [],
    notes: null,
  };
}

export function buildCorrectedSlipFromSo(
  extracted: unknown,
  header: SoHeaderSnapshot | null,
  items: SoItemSnapshot[],
): Record<string, unknown> | null {
  if (!extracted || typeof extracted !== 'object' || Array.isArray(extracted)) return null;
  const ai = extracted as Record<string, unknown>;
  if (!header) return null;

  const out: Record<string, unknown> = { ...ai };

  const sameText = (a: unknown, b: unknown): boolean => (text(a) ?? '') === (text(b) ?? '');
  const putText = (key: string, v: unknown): void => {
    if (!sameText(ai[key], v)) out[key] = text(v);
  };
  const putOpt = (key: string, v: unknown): void => {
    const cur = (ai[key] as { value?: unknown } | null | undefined)?.value;
    if (!sameText(cur, v)) out[key] = optMatch(v);
  };

  const debtor = text(col(header, 'debtor_name'));
  if (debtor !== null) putText('customerName', debtor === SHELL_NAME ? null : debtor);

  const addressKey = text(ai.addressLine1) !== null || text(ai.address) === null
    ? 'addressLine1'
    : 'address';
  putText(addressKey, col(header, 'address1'));
  putText('city', col(header, 'city'));
  putText('postcode', col(header, 'postcode'));
  putOpt('addressStateMatch', col(header, 'customer_state'));

  const invPhones = [unprefixPhone(col(header, 'phone')), unprefixPhone(col(header, 'emergency_contact_phone'))]
    .filter((p): p is string => p !== null);
  const aiPhones = (Array.isArray(ai.phones) ? (ai.phones as unknown[]) : []).map((p) => text(p) ?? '');
  const aiHead = aiPhones.slice(0, 2);
  if (aiHead.length !== invPhones.length || aiHead.some((p, i) => p !== invPhones[i])) {
    out.phones = invPhones;
  }

  putText('customerSoRef', col(header, 'customer_so_no'));
  putOpt('customerTypeMatch', col(header, 'customer_type'));
  putOpt('buildingTypeMatch', col(header, 'building_type'));

  const method = text(col(header, 'payment_method'));
  putOpt('paymentMethodMatch', method);
  if (method === 'Merchant') putOpt('bankMatch', col(header, 'merchant_provider'));
  putText('approvalCode', col(header, 'approval_code'));

  const depositSen = numOrNull(col(header, 'deposit_sen'));
  const invDeposit = depositSen !== null && depositSen > 0 ? depositSen / 100 : null;
  if ((numOrNull(ai.depositRm) ?? 0) !== (invDeposit ?? 0)) out.depositRm = invDeposit;

  const deliv = text(col(header, 'customer_delivery_date'));
  if (deliv !== null) putText('deliveryDate', deliv);

  const slipLines = Array.isArray(ai.lines) ? (ai.lines as Array<Record<string, unknown>>) : [];
  const slipItems = items.filter(isSlipLine);
  out.lines = alignSoLinesToSlip(slipLines, slipItems).map(({ item, slip }) => {
    const base = slip ?? blankSlipLine();
    const v = variantsOf(item);
    const line: Record<string, unknown> = { ...base };

    const qty = numOrNull(col(item, 'qty')) ?? 1;
    if (numOrNull(base.qtyGuess) !== qty) line.qtyGuess = qty;

    const code = text(col(item, 'item_code'));
    const baseCode = (base.skuMatch as { code?: unknown } | null | undefined)?.code;
    if (upperCode(baseCode) !== upperCode(code)) line.skuMatch = codeMatch(code);

    const fabric = text(v.fabricCode);
    if (fabric !== null) {
      const baseFabric = (base.fabricMatch as { code?: unknown } | null | undefined)?.code;
      if (upperCode(baseFabric) !== upperCode(fabric)) line.fabricMatch = codeMatch(fabric);
    }
    if (Array.isArray(v.specials)) {
      const invSpecials = (v.specials as unknown[])
        .map((s) => text(s))
        .filter((s): s is string => s !== null);
      const baseSpecials = (Array.isArray(base.specialsMatch) ? (base.specialsMatch as unknown[]) : [])
        .map((s) => upperCode((s as { code?: unknown } | null | undefined)?.code));
      const invUpper = invSpecials.map((s) => s.toUpperCase());
      if (baseSpecials.length !== invUpper.length || baseSpecials.some((s, i) => s !== invUpper[i])) {
        line.specialsMatch = invSpecials.map((s) => codeMatch(s)).filter((s): s is CodeMatch => s !== null);
      }
    }
    return line;
  });

  return out;
}

export async function noteScanDraftAccepted(
  svc: SupabaseClient,
  docNo: string,
): Promise<void> {
  try {
    const { data: jobRow } = await svc
      .from('scan_jobs')
      .select('sample_id')
      .eq('so_doc_no', docNo)
      .not('sample_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!jobRow) return;
    const j = jobRow as { sampleId?: string | null; sample_id?: string | null };
    const sampleId = j.sampleId ?? j.sample_id ?? null;
    if (!sampleId) return;

    const { data: edits } = await svc
      .from('mfg_so_audit_log')
      .select('id')
      .eq('so_doc_no', docNo)
      .not('action', 'in', NON_EDIT_ACTIONS)
      .or('source.is.null,source.neq.automation')
      .limit(1);
    const wasEdited = Array.isArray(edits) && edits.length > 0;

    const { data: sample } = await svc
      .from('so_scan_samples')
      .select('extracted, status')
      .eq('id', sampleId)
      .maybeSingle();
    const s = sample as { extracted?: unknown; status?: string | null } | null;
    if (!s || s.status !== SAMPLE_EXTRACTED || s.extracted == null) return;

    if (!wasEdited) {
      await svc
        .from('so_scan_samples')
        .update({ corrected: s.extracted, status: SAMPLE_ACCEPTED })
        .eq('id', sampleId)
        .eq('status', SAMPLE_EXTRACTED);
      return;
    }

    const [{ data: headerRow }, { data: itemRows }] = await Promise.all([
      svc.from('mfg_sales_orders').select(SO_HEADER_COLS).eq('doc_no', docNo).maybeSingle(),
      svc
        .from('mfg_sales_order_items')
        .select(SO_ITEM_COLS)
        .eq('doc_no', docNo)
        .order('line_no', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true }),
    ]);
    const corrected = buildCorrectedSlipFromSo(
      s.extracted,
      (headerRow as SoHeaderSnapshot | null) ?? null,
      ((itemRows as SoItemSnapshot[] | null) ?? []),
    );
    if (corrected === null) return;

    if (JSON.stringify(corrected) === JSON.stringify(s.extracted)) return;

    await svc
      .from('so_scan_samples')
      .update({ corrected, status: SAMPLE_CORRECTED })
      .eq('id', sampleId)
      .eq('status', SAMPLE_EXTRACTED);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[scan-sample-review] review note failed (non-fatal):', docNo, (e as Error).message);
  }
}

export async function notePiScanAccepted(
  svc: SupabaseClient,
  args: { piId: string; invoiceNumber: string },
): Promise<void> {
  try {
    const { piId, invoiceNumber } = args;
    const { data: jobRow, error: jobErr } = await svc
      .from('scan_jobs')
      .select('sample_id')
      .eq('linked_doc_no', invoiceNumber)
      .eq('document_type', 'PI')
      .not('sample_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (jobErr || !jobRow) return;
    const j = jobRow as { sampleId?: string | null; sample_id?: string | null };
    const sampleId = j.sampleId ?? j.sample_id ?? null;
    if (!sampleId) return;

    const { data: edits, error: editsErr } = await svc
      .from('entity_audit_log')
      .select('id')
      .eq('entity_type', 'PURCHASE_INVOICE')
      .eq('entity_id', piId)
      .not('action', 'in', '("CREATE","POST")')
      .limit(1);
    if (editsErr) return;
    const wasEdited = Array.isArray(edits) && edits.length > 0;

    const { data: sample, error: sampleErr } = await svc
      .from('so_scan_samples')
      .select('extracted, status, document_type')
      .eq('id', sampleId)
      .maybeSingle();
    if (sampleErr) return;
    const s = sample as { extracted?: unknown; status?: string | null; document_type?: string | null } | null;
    if (!s || s.status !== SAMPLE_EXTRACTED || s.document_type !== 'PI' || s.extracted == null) return;

    if (!wasEdited) {
      await svc
        .from('so_scan_samples')
        .update({ corrected: s.extracted, status: SAMPLE_ACCEPTED })
        .eq('id', sampleId)
        .eq('status', SAMPLE_EXTRACTED);
      return;
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[scan-sample-review] PI review note failed (non-fatal):', args.invoiceNumber, (e as Error).message);
  }
}
