/**
 * What the finance system answers the review sign-ins (forwardClaims branches here with env.REVIEW): claims, petty
 * cash, payment requests, cleaning invoices, utility bill requests and the books' small calls, all answered from the
 * review copy. Nothing is sent anywhere. The route files do their own checks before this, as they do for staff.
 * Field sign-ins see their own papers; the office sign-in sees all of the copy's.
 */
import { type Env, all, fail, nowIso } from './db';
import { type Session, isFieldRole } from './auth';
import { records, record, keep, add, writing, nextNumber, keepFile, sendFile, answer, missing, type Stored } from './reviewStore';

interface Upload { name: string; mime: string; dataBase64: string }
interface Kept { id: string; fileName: string; mime: string; officialDoc?: boolean }
type Body = Record<string, unknown>;
type Paper = Body & { id: string; status: string; amountSen: number; files: Kept[] };

const RECEIPT = 'claim-receipt', REQUEST = 'claim-request', INVOICE = 'cleaning-invoice', UTILITY = 'utility-request';
const FLOAT_SEN = 30000;
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
const positive = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const refuse = (message: string) => fail('VALIDATION', message, 422);

async function store(env: Env, folder: string, files: unknown, extra: Partial<Kept> = {}): Promise<Kept[]> {
  const out: Kept[] = [];
  for (const f of (Array.isArray(files) ? files : []) as Upload[]) {
    const id = crypto.randomUUID();
    await keepFile(env, `${folder}/${id}`, Uint8Array.from(atob(String(f.dataBase64 ?? '')), c => c.charCodeAt(0)), String(f.mime));
    out.push({ id, fileName: String(f.name), mime: String(f.mime), ...extra });
  }
  return out;
}

/** A sample reading's own figures, from the files' content: the same file always reads the same, another one otherwise,
 *  so a second receipt is not taken for the first. Nothing is read from the page. */
async function sampleReading(files: unknown): Promise<{ no: string; party: number; amountSen: number }> {
  const data = (Array.isArray(files) ? files : []).map(f => String((f as Upload | null)?.dataBase64 ?? '')).join('|');
  const hash = new DataView(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data)));
  return { no: String(hash.getUint32(0)).padStart(10, '0'), party: 1 + (hash.getUint32(4) % 900), amountSen: 2000 + (hash.getUint32(8) % 20000) };
}

/** The lines as the engine answers them: the department, and the words for what each is on. */
async function linesOf(env: Env, lines: unknown, department: string): Promise<Body[]> {
  const names = new Map((await all<{ id: string; x: string }>(env, `SELECT u.id, p.name || ' ' || u.unit_number AS x FROM units u JOIN properties p ON p.id = u.property_id
    UNION ALL SELECT id, title FROM maintenance_issues`)).map(r => [r.id, r.x]));
  return ((Array.isArray(lines) ? lines : []) as Body[]).map(l => ({ department: l.department ?? department, unitId: l.unitId ?? null, maintenanceIssueId: l.maintenanceIssueId ?? null,
    projectId: l.projectId ?? null, accountCode: null, amountSen: Number(l.amountSen ?? 0), description: text(l.description),
    targetLabel: names.get(String(l.maintenanceIssueId ?? l.unitId)) ?? null, subDepartmentId: l.subDepartmentId ?? null }));
}

const own = async (env: Env, s: Session, kind: string, id: string): Promise<Stored<Paper> | null> => {
  const r = await record<Paper>(env, kind, id);
  return r && (!isFieldRole(s.role) || r.owner === s.userId) ? r : null;
};

const departmentOf = (s: Session) => (s.role === 'technician' ? 'rental' : 'shared');

async function floatOf(env: Env, s: Session): Promise<Response> {
  const receipts = (await records<Paper>(env, RECEIPT, s.userId)).map(r => r.data).filter(r => r.floatId);
  const spent = receipts.filter(r => ['HANDED_IN', 'CHECKED'].includes(r.status)).reduce((n, r) => n + r.amountSen, 0);
  const asked = (await records<{ requestNo: string }>(env, 'claim-topup', s.userId))[0]?.data.requestNo ?? null;
  return answer({ float: { id: `rv-float-${s.userId}`, floatSen: FLOAT_SEN, balanceSen: FLOAT_SEN - spent, low: FLOAT_SEN - spent < FLOAT_SEN / 4,
    lastTopUpOn: null, topUpRequested: !!asked, topUpRequestNo: asked }, receipts });
}

async function getClaims(env: Env, s: Session, path: string[], query: URLSearchParams): Promise<Response | null> {
  const [head, id, sub, fileId] = path;
  const field = isFieldRole(s.role);
  if (head === 'me') return answer({ userId: s.userId, name: s.fullName, field, lineDepartment: departmentOf(s), route: field ? 'float' : 'finance', keepsFloat: field });
  if (head === 'my-bank') return answer({ bank: null });
  if (head === 'float') return floatOf(env, s);
  if (head === 'receipts' || head === 'requests') {
    const kind = head === 'receipts' ? RECEIPT : REQUEST;
    if (!id) {
      const month = query.get('month');
      // A utility bill's request is its sender's too, as in the engine: it is withdrawn from My claims.
      const rows = [...await records<Paper>(env, kind, s.userId), ...(kind === REQUEST ? await records<Paper>(env, UTILITY, s.userId) : [])].map(r => r.data).filter(r => !month || String(r.spendDate ?? r.createdAt).startsWith(month));
      return answer({ [head]: rows });
    }
    if (sub === 'paid-files') return answer({ files: [] });
    if (sub === 'files' && fileId) {
      const r = await own(env, s, kind, id);
      const f = r?.data.files.find(x => x.id === fileId);
      return f ? sendFile(env, `${id}/${f.id}`, f.fileName, f.mime) : missing();
    }
    return missing();
  }
  if (head === 'formal-invoices') return answer({ requests: [], receipts: [] });
  if (head === 'reno-review') return id ? missing() : answer({ requests: [] });
  if (head === 'revisions') return id ? missing() : answer({ revisions: [] });
  if (head === 'accounts') return answer({ accounts: [] });
  if (head === 'projects') return answer({ projects: [] });
  if (head === 'payees') return answer({ payees: [] });
  if (head === 'sub-departments') return answer({ subDepartments: [], mine: null });
  if (head === 'suppliers') return answer({ suppliers: [{ id: 'rv-supplier-1', code: 'S-001', name: 'Sample Hardware Supplies' }, { id: 'rv-supplier-2', code: 'S-002', name: 'Placeholder Cleaning Products' }] });
  if (head === 'purchase-orders') return answer({ purchaseOrders: [] });
  if (head === 'units') {
    return answer({ units: await all(env, `SELECT u.id, p.name AS building, u.unit_number AS "unitNumber" FROM units u JOIN properties p ON p.id = u.property_id ORDER BY 2, 3`) });
  }
  if (head === 'jobs') {
    return answer({ jobs: await all(env, `SELECT id, unit_id AS "unitId", title FROM maintenance_issues WHERE state <> 'resolved'${field ? ' AND assignee_user_id = ?' : ''} ORDER BY title`, ...(field ? [s.userId] : [])) });
  }
  return null;
}

async function postReceipt(env: Env, s: Session, b: Body): Promise<Response> {
  const asked = text(b.id);
  if (asked) {
    const there = await own(env, s, RECEIPT, asked);
    if (there) return answer({ id: asked, receiptNo: there.data.receiptNo, route: there.data.floatId ? 'float' : 'finance' });
  }
  const amountSen = positive(b.amountSen);
  if (!amountSen) return refuse('Enter the amount on the receipt.');
  // An id someone else's receipt already has is not taken over.
  const id = asked && !await record(env, RECEIPT, asked) ? asked : crypto.randomUUID();
  const float = isFieldRole(s.role) && b.payBack !== 'finance';
  const receiptNo = `SAMPLE-R-${String(await nextNumber(env, RECEIPT)).padStart(4, '0')}`;
  await add(env, RECEIPT, id, s.userId, {
    id, receiptNo, submitterName: s.fullName, floatId: float ? `rv-float-${s.userId}` : null, spendDate: text(b.spendDate) ?? today(), amountSen,
    vendorName: text(b.vendorName), note: text(b.note), status: 'HANDED_IN', rejectReason: null, lines: await linesOf(env, b.lines, departmentOf(s)),
    files: await store(env, id, b.files), supplierId: b.supplierId ?? null, purchaseOrderId: b.purchaseOrderId ?? null,
  });
  return answer({ id, receiptNo, route: float ? 'float' : 'finance', amountSen }, 201);
}

/** A payment request, new or sent again (same number). */
async function postRequest(env: Env, s: Session, b: Body, again?: string): Promise<Response> {
  const before = again ? await own(env, s, REQUEST, again) : null;
  if (again && !before) return missing();
  const asked = again ?? text(b.id);
  if (!again && asked) {
    const there = await own(env, s, REQUEST, asked);
    if (there) return answer({ id: asked, requestNo: there.data.requestNo, renoReview: false });
  }
  const amountSen = positive(b.amountSen);
  if (!amountSen) return refuse('Enter the bill or quotation total.');
  const id = again || (asked && !await record(env, REQUEST, asked)) ? asked! : crypto.randomUUID();
  const requestNo = before?.data.requestNo ?? `SAMPLE-PR-${String(await nextNumber(env, REQUEST)).padStart(4, '0')}`;
  const kept = Array.isArray(b.keepFileIds) ? (before?.data.files ?? []).filter(f => (b.keepFileIds as unknown[]).includes(f.id)) : [];
  await (again ? keep : add)(env, REQUEST, id, before?.owner ?? s.userId, {
    id, requestNo, type: b.type === 'DEPOSIT' ? 'DEPOSIT' : 'PAYMENT', payeeName: text(b.payeeName) ?? 'Sample Hardware Supplies', amountSen, status: 'SUBMITTED', reason: null,
    createdAt: before?.data.createdAt ?? nowIso(), wantedOn: text(b.wantedOn), note: text(b.note), lines: await linesOf(env, b.lines, departmentOf(s)),
    files: [...kept, ...await store(env, id, b.files)], vouchers: [], requesterName: before?.data.requesterName ?? s.fullName,
    supplierId: b.supplierId ?? null, purchaseOrderId: b.purchaseOrderId ?? null,
  });
  return answer({ id, requestNo, amountSen, renoReview: false }, 201);
}

async function postClaims(env: Env, s: Session, path: string[], b: Body): Promise<Response | null> {
  const [head, id, sub] = path;
  if (head === 'extract') {
    const { no, party, amountSen } = await sampleReading(b.files);
    const made = { amountSen, date: today(), vendorName: `Sample Hardware ${party} (demo reading)`, invoiceNumber: `SAMPLE-${no}`, items: 'Sample items' };
    return answer(b.kind === 'request' ? { ...made, supplier: null, dueDate: null, summary: 'Sample items' } : made);
  }
  if (head === 'already-booked') return answer({ matches: [] });
  if (head === 'receipts' && !id) return postReceipt(env, s, b);
  if (head === 'requests' && !id) return postRequest(env, s, b);
  if (head === 'requests' && id && sub === 'resubmit') return postRequest(env, s, b, id);
  if (head === 'float' && id === 'top-up-request') {
    const requestNo = `SAMPLE-TOPUP-${await nextNumber(env, 'claim-topup')}`;
    await add(env, 'claim-topup', requestNo, s.userId, { requestNo });
    return answer({ requestNo }, 201);
  }
  if ((head === 'receipts' || head === 'requests') && id) {
    const bills = head === 'requests' && sub === 'withdraw' ? await own(env, s, UTILITY, id) : null;
    const kind = head === 'receipts' ? RECEIPT : bills ? UTILITY : REQUEST;
    const r = bills ?? await own(env, s, kind, id);
    if (!r) return missing();
    if (sub === 'withdraw') {
      await keep(env, kind, id, r.owner, { ...r.data, status: head === 'receipts' ? 'REPLACED' : 'WITHDRAWN' });
      return answer({ ok: true });
    }
    if (sub === 'formal-invoice' || sub === 'balance') {
      await keep(env, kind, id, r.owner, { ...r.data, files: [...r.data.files, ...await store(env, id, b.files, { officialDoc: true })] });
      return answer({ ok: true, requestNo: r.data.requestNo }, 201);
    }
  }
  return null;
}

/* ---------- cleaning invoices ---------- */

interface Payment { id: string; paidAt: string; method: string; amountSen: number; note: string | null; hasSlip: boolean; receiptNo: string | null; receiptStatus: string | null; confirmed: boolean; slip?: Kept }
interface Invoice {
  id: string; invoiceNo: string; invoiceDate: string; customerName: string; phone: string | null; address: string | null; totalSen: number; recordedSen: number; confirmedSen: number;
  outstandingSen: number; status: string; lump: boolean; lines: { taskIds: string[]; day: string | null; description: string; amountSen: number }[]; payments: Payment[];
}
const sumOf = (lines: Invoice['lines']) => lines.reduce((n, l) => n + Number(l.amountSen), 0);
const settled = (i: Invoice): Invoice => {
  const recordedSen = i.payments.reduce((n, p) => n + p.amountSen, 0);
  return { ...i, recordedSen, outstandingSen: i.status === 'CANCELLED' ? 0 : Math.max(0, i.totalSen - recordedSen) };
};

async function cleaning(env: Env, s: Session, method: string, path: string[], query: URLSearchParams, b: Body): Promise<Response | null> {
  const [, id, sub, paymentId, leaf] = path;
  if (method === 'GET' && !id) {
    const ids = (query.get('ids') ?? '').split(',').filter(Boolean);
    const found = await Promise.all(ids.map(x => record<Invoice>(env, INVOICE, x)));
    return answer({ invoices: found.flatMap(r => (r ? [r.data] : [])) });
  }
  if (method === 'POST' && !id) {
    const key = String(b.key);
    const there = (await records<Invoice & { key?: string }>(env, INVOICE)).find(r => r.data.key === key);
    if (there) return answer({ invoice: there.data });
    const lines = b.lines as Invoice['lines'];
    const id = crypto.randomUUID(); // tasks.cleaning_invoice_id is a uuid
    const invoice: Invoice = settled({ id, invoiceNo: `SAMPLE-CI-${String(await nextNumber(env, INVOICE)).padStart(4, '0')}`, invoiceDate: text(b.invoiceDate) ?? today(),
      customerName: String(b.customerName), phone: text(b.phone), address: text(b.address), totalSen: sumOf(lines), recordedSen: 0, confirmedSen: 0, outstandingSen: 0,
      status: 'OPEN', lump: !!b.lump, lines, payments: [] });
    await add(env, INVOICE, id, s.userId, { ...invoice, key });
    return answer({ invoice }, 201);
  }
  const r = id ? await record<Invoice>(env, INVOICE, id) : null;
  if (!r) return missing();
  if (method === 'POST' && sub === 'revise') {
    const lines = b.lines as Invoice['lines'];
    await keep(env, INVOICE, r.id, r.owner, settled({ ...r.data, lines, totalSen: sumOf(lines), status: lines.length ? r.data.status : 'CANCELLED' }));
    return answer({ ok: true });
  }
  if (method === 'POST' && sub === 'payments') {
    const slip = b.slip ? (await store(env, r.id, [b.slip]))[0] : undefined;
    const invoice = settled({ ...r.data, payments: [...r.data.payments, { id: crypto.randomUUID(), paidAt: String(b.paidAt), method: String(b.method), amountSen: Number(b.amountSen),
      note: text(b.note), hasSlip: !!slip, receiptNo: null, receiptStatus: 'DRAFT', confirmed: false, slip }] });
    await keep(env, INVOICE, r.id, r.owner, invoice);
    return answer({ invoice }, 201);
  }
  if (method === 'GET' && sub === 'payments' && leaf === 'slip') {
    const slip = r.data.payments.find(p => p.id === paymentId)?.slip;
    return slip ? sendFile(env, `${r.id}/${slip.id}`, slip.fileName, slip.mime) : missing();
  }
  return null;
}

/* ---------- utility bills ---------- */

interface UtilityBill { amountSen: number }
interface UtilityRequest { id: string; requestNo: string; status: string; amountSen: number; createdAt: string; reason: string | null; decidedBy: string | null; bills: UtilityBill[]; lines: Body[] }
const billsSen = (bills: UtilityBill[]) => bills.reduce((n, x) => n + Number(x.amountSen ?? 0), 0);

async function utility(env: Env, s: Session, path: string[], b: Body): Promise<Response | null> {
  const [, what, id, step] = path;
  if (what === 'read') {
    const { amountSen } = await sampleReading([b.file]);
    return answer({ model: 'demo reading', read: { kind: 'electricity', billMonth: today().slice(0, 7), billDate: today(), dueDate: null, periodFrom: null, periodTo: null,
      currentChargesSen: amountSen, amountDueSen: amountSen, accountNoVisible: null, accountNoFull: null, depositSen: null, buildingName: 'Sample Heights', ownerName: null,
      meterPrevious: null, pageNo: 1, confidenceNotes: 'A sample reading: the demo does not read the page.' } });
  }
  if (what === 'payment-request' && !id) {
    const key = String(b.scanBatchId ?? crypto.randomUUID());
    const there = await record<UtilityRequest>(env, UTILITY, key);
    if (there) return answer({ id: there.data.id, requestNo: there.data.requestNo, amountSen: there.data.amountSen });
    const bills = (b.bills ?? []) as UtilityBill[];
    const made: UtilityRequest & Body = { id: key, requestNo: `SAMPLE-UB-${String(await nextNumber(env, UTILITY)).padStart(4, '0')}`, status: 'SUBMITTED', amountSen: billsSen(bills),
      createdAt: nowIso(), reason: null, decidedBy: null, bills, lines: await linesOf(env, bills, 'rental'),
      type: 'PAYMENT', payeeName: text(b.provider), fromBills: true, wantedOn: null, note: text(b.note), files: [], vouchers: [], requesterName: s.fullName };
    await add(env, UTILITY, key, s.userId, made);
    return answer({ id: made.id, requestNo: made.requestNo, amountSen: made.amountSen }, 201);
  }
  const r = id ? await record<UtilityRequest>(env, UTILITY, id) : null;
  if (!r) return missing();
  const bills = (b.bills ?? []) as UtilityBill[];
  const next: UtilityRequest = step === 'withdraw'
    ? { ...r.data, status: 'WITHDRAWN' }
    : { ...r.data, bills, amountSen: billsSen(bills), lines: await linesOf(env, bills, 'rental'), ...(step === 'resubmit' ? { status: 'SUBMITTED', reason: null } : {}) };
  await keep(env, UTILITY, r.id, r.owner, next);
  return answer({ id: next.id, requestNo: next.requestNo, amountSen: next.amountSen });
}

/** The finance system's answer to one forwarded call, from the copy. */
export const reviewClaims = (env: Env, session: Session, method: 'GET' | 'POST', enginePath: string, body?: unknown): Promise<Response> =>
  method === 'GET' ? answerClaims(env, session, method, enginePath, body) : writing(env, tx => answerClaims(tx, session, method, enginePath, body));

async function answerClaims(env: Env, session: Session, method: 'GET' | 'POST', enginePath: string, body?: unknown): Promise<Response> {
  const [pathPart = '', search = ''] = enginePath.split('?');
  const path = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
  const query = new URLSearchParams(search);
  const b = (body && typeof body === 'object' ? body : {}) as Body;
  let res: Response | null = null;
  if (path[0] === 'cleaning-invoices') res = await cleaning(env, session, method, path, query, b);
  else if (path[0] === 'utility-bills') res = await utility(env, session, path, b);
  else if (path[0] === 'finance-waiting') res = answer({ count: (await records<Paper>(env, REQUEST)).filter(r => r.data.status === 'SUBMITTED').length });
  else if (path[0] === 'airbnb-journals') {
    const lines = (b.lines ?? []) as { debitSen?: number }[];
    res = answer({ jeNo: `SAMPLE-JE-${String(b.docNo ?? '')}`.slice(0, 40), jeId: null, totalSen: lines.reduce((n, l) => n + Number(l.debitSen ?? 0), 0), status: 'POSTED' });
  }
  else if (path[0] === 'stay-months') res = answer({ kinds: [] });
  else if (path[0] === 'owner-ledger') res = answer(path[1] === 'bills' ? { left: 0 } : { kinds: [], banks: [{ code: 'SAMPLE', name: 'Sample Bank', isDefault: true }] });
  else res = method === 'GET' ? await getClaims(env, session, path, query) : await postClaims(env, session, path, b);
  return res ?? fail('REVIEW_ACCOUNT', 'Not available in the review account.', 403);
}

/** Paid on the Unit report, in the copy: a sample voucher of each kind, nothing paid to anyone. */
export function reviewOwnerPay(body: unknown): Response {
  const units = ((body as { units?: { kind: string; amountSen: number }[] })?.units ?? []);
  const kinds = [...new Set(units.map(u => u.kind))];
  return answer({ vouchers: kinds.map(kind => {
    const of = units.filter(u => u.kind === kind);
    return { kind, ref: `SAMPLE-${kind}`, id: `rv-voucher-${kind}`, pvNumber: `SAMPLE-PV-${kind}`, units: of.length, totalSen: of.reduce((n, u) => n + Number(u.amountSen), 0), posted: false, problem: null };
  }) });
}
