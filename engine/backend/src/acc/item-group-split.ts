import { resolveLineAccounts, type LineAccountKey } from './reno-accounts';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped throughout the acc layer */

const isRenovation = (it: GroupSplitLine): boolean => String(it.item_group ?? '').trim().toUpperCase() === 'RENOVATION';
type Db = any;

/** `account_code`: a purchase line keyed by account (chew, 18 Nov 2026, stock codes not complete yet): it books there,
    whatever its group (none needed). */
export type GroupSplitLine = { item_group: string | null; line_total_sen: number | null; item_code?: string | null; account_code?: string | null };
export type GroupAmount = { groupCode: string; accountCode: string; myrSen: number };
export type GroupSplitResult =
  | { ok: true; groups: GroupAmount[] }
  | { ok: false; status: 'no_lines' | 'line_ungrouped' | 'group_unbound' | 'post_failed'; reason: string };

export async function splitByItemGroup(
  sb: Db,
  p: {
    companyId: number | null;
    docNo: string;
    items: GroupSplitLine[];
    account: 'purchase_account' | 'sales_account';
    myrSen: (sen: number) => number;
    totalSen: number;
  },
): Promise<GroupSplitResult> {
  const noun = p.account === 'purchase_account' ? 'purchase' : 'sale';
  if (p.items.length === 0) {
    return { ok: false, status: 'no_lines', reason: `${p.docNo} has no lines — a ${noun} cannot be classified without them.` };
  }
  const productOf = new Map<string, LineAccountKey>();
  if (p.account === 'purchase_account') {
    const codes = [...new Set(p.items.filter(isRenovation).map((it) => String(it.item_code ?? '').trim()).filter(Boolean))];
    if (codes.length > 0) {
      const { data, error } = await sb.from('mfg_products').select('code, category_group, sub_category, status')
        .eq('company_id', p.companyId).in('code', codes);
      if (error) return { ok: false, status: 'post_failed', reason: `products: ${error.message}` };
      const rows = ((data ?? []) as Array<{ code: string; category_group: string | null; sub_category: string | null; status: string | null }>)
        .sort((a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE'));
      for (const r of rows) {
        const group = String(r.category_group ?? '').trim().toUpperCase();
        if (!productOf.has(r.code) && group) {
          productOf.set(r.code, { group, subCategory: r.sub_category ? String(r.sub_category).trim().toUpperCase() : null });
        }
      }
    }
  }
  const keyOf = new Map<string, LineAccountKey>();
  const foreignByGroup = new Map<string, number>();
  const ownAccount = new Map<string, string>();
  for (const it of p.items) {
    const own = p.account === 'purchase_account' ? String(it.account_code ?? '').trim() : '';
    if (own) {
      const label = `account ${own}`;
      ownAccount.set(label, own);
      foreignByGroup.set(label, (foreignByGroup.get(label) ?? 0) + Number(it.line_total_sen ?? 0));
      continue;
    }
    const prod = isRenovation(it) ? productOf.get(String(it.item_code ?? '').trim()) : undefined;
    const g = prod?.group ?? String(it.item_group ?? '').trim().toUpperCase();
    if (!g) {
      return { ok: false, status: 'line_ungrouped', reason: `${p.docNo} has a line with no product group — fix the line, then post.` };
    }
    const label = prod?.subCategory ? `${g} / ${prod.subCategory}` : g;
    if (prod?.subCategory && !keyOf.has(label)) keyOf.set(label, prod);
    foreignByGroup.set(label, (foreignByGroup.get(label) ?? 0) + Number(it.line_total_sen ?? 0));
  }
  const groupCodes = [...foreignByGroup.keys()];
  const accountOf = new Map<string, string>(ownAccount);
  const subKeys = groupCodes.filter((k) => keyOf.has(k));
  if (subKeys.length > 0) {
    const res = await resolveLineAccounts(sb, p.companyId as number, subKeys.map((k) => keyOf.get(k) as LineAccountKey), p.account);
    if (!res.ok) return { ok: false, status: res.status, reason: `${p.docNo}: ${res.reason}` };
    for (const k of subKeys) accountOf.set(k, res.accountOf(keyOf.get(k) as LineAccountKey));
  }
  const plainCodes = groupCodes.filter((k) => !keyOf.has(k) && !ownAccount.has(k));
  if (plainCodes.length > 0) {
    const { data: bindsRaw, error: bindsErr } = await sb
      .from('acc_item_group_accounts')
      .select(`group_code, ${p.account}`)
      .eq('company_id', p.companyId)
      .in('group_code', plainCodes);
    if (bindsErr) return { ok: false, status: 'post_failed', reason: `group bindings: ${bindsErr.message}` };
    for (const b of (bindsRaw ?? []) as Array<Record<string, unknown>>) {
      const code = String(b[p.account] ?? '').trim();
      if (code) accountOf.set(String(b.group_code), code);
    }
  }
  const unbound = plainCodes.filter((g) => !accountOf.get(g));
  if (unbound.length > 0) {
    return {
      ok: false,
      status: 'group_unbound',
      reason: `${unbound.join(', ')} ${unbound.length === 1 ? 'is' : 'are'} not bound to a ${p.account === 'purchase_account' ? 'purchase' : 'sales'} account for this company — bind ${unbound.length === 1 ? 'it' : 'them'} on Accounting → Item Groups, then post again.`,
    };
  }
  const groups: GroupAmount[] = groupCodes.map((g) => ({
    groupCode: g,
    accountCode: accountOf.get(g) as string,
    myrSen: p.myrSen(foreignByGroup.get(g) ?? 0),
  }));
  const drift = p.totalSen - groups.reduce((s, g) => s + g.myrSen, 0);
  if (drift !== 0) {
    const biggest = groups.reduce((a, b) => (b.myrSen > a.myrSen ? b : a));
    biggest.myrSen += drift;
  }
  return { ok: true, groups };
}
