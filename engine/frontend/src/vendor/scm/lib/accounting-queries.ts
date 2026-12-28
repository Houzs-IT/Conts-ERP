import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Department } from '../../../conts/department';
import { authedFetch } from './authed-fetch';
import { idempotentInit } from '../../../lib/idempotency';
import { writeFailedAs } from './mutation-error';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import type { DebtorPartyColumns, DebtorPartyValues } from './debtor-party';

// baseQuery is a custom-hook factory — only ever called from use* hooks below.
// eslint-disable-next-line react-hooks/rules-of-hooks
const baseQuery = <T>(key: string[], path: string) => useQuery({
  queryKey: key,
  queryFn: () => authedFetch<T>(path),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export type Account = {
  account_code: string;
  account_name: string;
  account_type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
  parent_code: string | null;
  section?: string | null;
  is_active: boolean;
  /** True for the money set (bank / cash / e-wallet — what Daily Bank shows).
      The PV "Paid From" picker offers only these. */
  acc_money?: boolean | null;
  /** AutoCount's special-account column (0347). SDC/SCC/SBS are CONTROL
      accounts — pickers hide them, the server refuses them (由模块自动过账). */
  special_type?: string | null;
};

/* The CONTROL specials — AR (SDC), AP + customer deposits (SCC), stock (SBS).
   ONE frontend home on purpose; the server's requireLeafAccount holds the
   enforcing copy (a browser cannot import the Worker's), and this one only
   decides what the pickers and the Chart page SHOW. */
export const isControlSpecial = (special: string | null | undefined): boolean =>
  special === 'SDC' || special === 'SCC' || special === 'SBS';
/* 父户不记账, one home for the screens (docs/bugs/0693). A header is any
   account with a sub-account — RETIRED sub-accounts included: the owner's
   900-R006 RENTAL- SHOWROOM kept three retired showrooms under it and was still
   a header to him, while every picker (built from the active list alone)
   called it a leaf and the GL gate (which counts every child) refused it at
   approve. The gate's rule is the rule; this is the same rule for the pickers,
   so hand the WHOLE chart in, never a pre-filtered list. */
export const leafAccounts = (all: Account[]): Account[] => {
  const parents = new Set(all.map((a) => a.parent_code).filter((p): p is string => !!p));
  return all.filter((a) => a.is_active && !parents.has(a.account_code));
};
/** What a hand-picked line may debit or credit: a leaf that is not a CONTROL
    account (AR / AP + deposits / stock post through their modules — 由模块过账). */
export const postableAccounts = (all: Account[]): Account[] =>
  leafAccounts(all).filter((a) => !isControlSpecial(a.special_type));
export type AccountSection = { section: string; type: Account['account_type'] };
export const useAccounts = () => baseQuery<{ accounts: Account[]; sections?: AccountSection[] }>(
  ['accounts'], `/accounting/accounts`,
);

export type AccountRoles = { roles: Record<string, string>; overridden: Record<string, string> };
export const useAccountRoles = () => baseQuery<AccountRoles>(
  ['account-roles'], `/accounting/roles`,
);

export const useSaveBankDefault = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (accountCode: string) => authedFetch<{ ok: boolean; accountCode: string }>(
      `/accounting/roles/BANK_DEFAULT`,
      { method: 'PUT', body: JSON.stringify({ accountCode }) },
    ),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['account-roles'] }); void qc.invalidateQueries({ queryKey: ['ledger-setup-status'] }); },
    onError: writeFailedAs('Default bank not saved'),
  });
};

export type JournalEntry = {
  id: string;
  je_no: string;
  entry_date: string;
  source_type: string;
  source_doc_no: string | null;
  narration: string | null;
  total_debit_sen: number;
  total_credit_sen: number;
  posted: boolean;
  posted_at: string | null;
  reversed: boolean;
  created_at: string;
};
export type JournalEntryLine = {
  project_id?: number | null;
  unit_id?: string | null;
  id: string;
  journal_entry_id: string;
  line_no: number;
  account_code: string;
  debit_sen: number;
  credit_sen: number;
  party_type: string | null;
  party_code: string | null;
  party_name: string | null;
  notes: string | null;
  department?: string | null;
};
export const useJournalEntries = (filters?: {
  sourceType?: string; sourceDocNo?: string; from?: string; to?: string; posted?: boolean;
}) => {
  const params = new URLSearchParams();
  if (filters?.sourceType)  params.set('sourceType',  filters.sourceType);
  if (filters?.sourceDocNo) params.set('sourceDocNo', filters.sourceDocNo);
  if (filters?.from)        params.set('from',        filters.from);
  if (filters?.to)          params.set('to',          filters.to);
  if (filters?.posted != null) params.set('posted', String(filters.posted));
  const qs = params.toString();
  return baseQuery<{ journalEntries: JournalEntry[] }>(
    ['journal-entries', qs],
    `/accounting/journal-entries${qs ? `?${qs}` : ''}`,
  );
};
export const useJournalEntryDetail = (id: string | null) => useQuery({
  queryKey: ['journal-entry-detail', id],
  queryFn: () => authedFetch<{ journalEntry: JournalEntry; lines: JournalEntryLine[] }>(`/accounting/journal-entries/${id}`),
  enabled: Boolean(id),
  staleTime: 30_000,
});

export type JeLineIn = {
  accountCode: string;
  debitSen?: number;
  creditSen?: number;
  partyType?: string | null;
  partyCode?: string | null;
  partyName?: string | null;
  notes?: string | null;
  department?: Department | null;
  projectId?: number | null;
  unitId?: string | null;
};
export const useCreateJournalEntry = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      entryDate?: string;
      sourceType?: string;
      sourceDocNo?: string | null;
      narration?: string | null;
      lines: JeLineIn[];
    }) => authedFetch<{ journalEntry: JournalEntry; lineCount: number }>(
      `/accounting/journal-entries`, { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['journal-entries'] });
      qc.invalidateQueries({ queryKey: ['account-balances'] });
    },
    onError: writeFailedAs('Journal entry not created'),
  });
};

export const usePostJournalEntry = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{ journalEntry: JournalEntry }>(
      `/accounting/journal-entries/${id}/post`, { method: 'POST' },
    ),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['journal-entries'] });
      qc.invalidateQueries({ queryKey: ['journal-entry-detail', id] });
      qc.invalidateQueries({ queryKey: ['gl-entries'] });
      qc.invalidateQueries({ queryKey: ['account-balances'] });
    },
    onError: writeFailedAs('Journal entry not posted'),
  });
};

export type GlEntry = {
  line_id: string;
  je_no: string;
  entry_date: string;
  source_type: string;
  source_doc_no: string | null;
  line_no: number;
  account_code: string;
  account_name: string;
  account_type: string;
  debit_sen: number;
  credit_sen: number;
  party_type: string | null;
  party_code: string | null;
  party_name: string | null;
  notes: string | null;
  posted: boolean;
  posted_at: string | null;
  reversed?: boolean;
  reversed_by_je?: string | null;
};
export const reversalSideOf = (r: { reversed?: boolean; reversed_by_je?: string | null }): 'reversed' | 'contra' | '' =>
  r.reversed ? 'reversed' : r.reversed_by_je ? 'contra' : '';
export const useGlEntries = (filters?: { accountCode?: string; from?: string; to?: string; showReversed?: boolean }) => {
  const params = new URLSearchParams();
  if (filters?.accountCode) params.set('accountCode', filters.accountCode);
  if (filters?.from)        params.set('from',        filters.from);
  if (filters?.to)          params.set('to',          filters.to);
  if (filters?.showReversed) params.set('showReversed', '1');
  const qs = params.toString();
  return baseQuery<{ glEntries: GlEntry[] }>(
    ['gl-entries', qs],
    `/accounting/gl${qs ? `?${qs}` : ''}`,
  );
};

export type AccountBalance = {
  account_code: string;
  account_name: string;
  account_type: string;
  total_debit_sen: number;
  total_credit_sen: number;
  balance_sen: number;
};
export type BalancesQuery = { department?: Department | ''; from?: string; to?: string };
export const balancesPath = (q: BalancesQuery = {}): string => {
  const p = new URLSearchParams();
  if (q.department) p.set('department', q.department);
  if (q.from) p.set('from', q.from);
  if (q.to) p.set('to', q.to);
  const qs = p.toString();
  return `/accounting/balances${qs ? `?${qs}` : ''}`;
};
export const useAccountBalances = (q: BalancesQuery = {}) => baseQuery<{ balances: AccountBalance[] }>(
  ['account-balances', q.department ?? '', q.from ?? '', q.to ?? ''], balancesPath(q),
);

export type ChartCompany = { id: number; code: string };
export type ChartRow = {
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
  parentCode: string | null;
  accMoney: boolean;
  special: string | null;
  section: string | null;
  perCompany: Partial<Record<number, { active: boolean }>>;
};
export const useChartUnion = () => baseQuery<{ companies: ChartCompany[]; sections: AccountSection[]; accounts: ChartRow[] }>(
  ['chart-union'], `/accounting/chart`,
);

export const useChartTick = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { companyId: number; code: string; active: boolean }) =>
      authedFetch(`/accounting/chart/tick`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chart-union'] });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
};

export type ChartImportRow = {
  code: string; name: string; accountType: string;
  section?: string | null;
  parentCode: string | null; accMoney: boolean; specialType?: string | null; shared: boolean;
};
export type ChartImportParty = { code: string; name: string; controlCode: string; kind: 'DEBTOR' | 'CREDITOR' };
export type ChartPartyResult = { debtors: number; creditors: number; renamed: number; kept: number; errors: { code: string; error: string }[] };
export const useChartImport = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { companyId: number; rows: ChartImportRow[]; parties?: ChartImportParty[]; supplierMatches?: Record<string, string> }) =>
      authedFetch<{ ok: boolean; imported: number; shared: number; sharedTo: number[]; parties?: ChartPartyResult | null }>(
        `/accounting/chart/import`, { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chart-union'] });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
      void qc.invalidateQueries({ queryKey: ['suppliers-paged'] });
    },
  });
};
export const useChartImportMatch = () => useMutation({
  mutationFn: (body: { companyId: number; parties: ChartImportParty[] }) =>
    authedFetch<{ suppliers: { id: string; code: string; name: string }[]; matches: Record<string, string> }>(
      `/accounting/chart/import/match`, { method: 'POST', body: JSON.stringify(body) },
    ),
});

export const useChartCreate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      code: string; name: string;
      section?: string; accountType?: string;
      parentCode?: string | null; accMoney?: boolean; specialType?: string | null;
      depreciation?: { code: string; name: string };
      companyIds?: number[];
    }) =>
      authedFetch<{ ok: boolean; code: string; companies: number[]; depreciationCode?: string }>(
        `/accounting/chart/account`, { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chart-union'] });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
};

export const useChartRename = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { oldCode: string; newCode: string }) =>
      authedFetch<{ ok: boolean; moved: Record<string, number> }>(
        `/accounting/chart/rename`, { method: 'PUT', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chart-union'] });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
};

export const useChartUpdate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { code: string; name?: string; accountType?: string; accMoney?: boolean; parentCode?: string | null; section?: string }) =>
      authedFetch<{ ok: boolean; companies: number }>(
        `/accounting/chart/update`, { method: 'PUT', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chart-union'] });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
};

export const useChartDelete = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      authedFetch<{ ok: boolean; companies: number }>(
        `/accounting/chart/account?code=${encodeURIComponent(code)}`, { method: 'DELETE' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chart-union'] });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
};

export type OtherDebtor = {
  id: string; name: string; phone: string | null; notes: string | null;
  is_active: boolean; outstanding_sen: number;
} & Partial<DebtorPartyColumns>;
export type DebtorBillLine = { id: string; line_no: number; description: string | null; credit_account_code: string | null; amount_sen: number };
export type DebtorBill = {
  id: string; bill_number: string; bill_date: string;
  total_sen: number; received_sen: number; status: string; notes: string | null;
  lines?: DebtorBillLine[];
};
export type DebtorReceipt = {
  id: string; receipt_number: string; receipt_date: string;
  bank_account_code: string; total_sen: number; status: string;
  submitted_at: string | null; submitted_by: string | null;
  checked_at: string | null; checked_by: string | null;
  approved_at: string | null; approved_by: string | null;
  posted_at: string | null; notes: string | null;
};

export const useOtherDebtors = () => baseQuery<{ debtors: OtherDebtor[] }>(
  ['other-debtors'], `/other-debtors`,
);
export const useDebtorDetail = (id: string | null) => useQuery({
  queryKey: ['other-debtor-detail', id],
  queryFn: () => authedFetch<{ debtor: OtherDebtor; bills: DebtorBill[]; receipts: DebtorReceipt[] }>(`/other-debtors/${id}`),
  enabled: !!id,
});

const invalidateDebtors = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['other-debtors'] });
  void qc.invalidateQueries({ queryKey: ['other-debtor-detail'] });
};

export const useCreateDebtor = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; phone?: string; notes?: string } & Partial<DebtorPartyValues>) =>
      authedFetch<{ ok: boolean; debtor: { id: string } }>(`/other-debtors`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => invalidateDebtors(qc),
  });
};
export const useUpdateDebtor = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; phone?: string; notes?: string; isActive?: boolean } & Partial<DebtorPartyValues>) =>
      authedFetch(`/other-debtors/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => invalidateDebtors(qc),
  });
};
export const useCreateDebtorBill = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ debtorId, idempotencyKey, ...body }: {
      debtorId: string; billDate?: string; notes?: string; idempotencyKey?: string;
      lines: Array<{ description?: string; creditAccountCode?: string; amountSen: number }>;
    }) => authedFetch<{ ok: boolean; bill: { billNumber: string; totalSen: number } }>(
      `/other-debtors/${debtorId}/bills`, idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) }),
    ),
    onSuccess: () => invalidateDebtors(qc),
  });
};
export const useUpdateDebtorBill = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ billId, body }: {
      billId: string;
      body: { billDate?: string; notes?: string; lines?: Array<{ description?: string; creditAccountCode?: string; amountSen: number }> };
    }) => authedFetch<{ ok: boolean; bill: { id: string; billNumber: string; totalSen: number }; reposted?: boolean; jeNo?: string }>(
      `/other-debtors/bills/${billId}`, { method: 'PATCH', body: JSON.stringify(body) },
    ),
    onSuccess: () => invalidateDebtors(qc),
  });
};
export const useCancelDebtorBill = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (billId: string) =>
      authedFetch(`/other-debtors/bills/${billId}/cancel`, { method: 'POST' }),
    onSuccess: () => invalidateDebtors(qc),
  });
};
export const useCreateDebtorReceipt = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ debtorId, idempotencyKey, ...body }: {
      debtorId: string; receiptDate?: string; bankAccountCode: string; notes?: string; postNow?: boolean; idempotencyKey?: string;
      allocations: Array<{ billId: string; amountSen: number }>;
    }) => authedFetch<{ ok: boolean; receipt: { id?: string; receiptNumber: string; totalSen?: number }; posted?: boolean; jeNo?: string }>(
      `/other-debtors/${debtorId}/receipts`, idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) }),
    ),
    onSuccess: () => { invalidateDebtors(qc); void qc.invalidateQueries({ queryKey: ['receipts'] }); },
  });
};
export const useDebtorReceiptAction = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ receiptId, action, note }: {
      receiptId: string; action: 'submit' | 'withdraw' | 'check' | 'reject' | 'approve'; note?: string;
    }) => authedFetch(`/other-debtors/receipts/${receiptId}/${action}`, {
      method: 'POST', body: JSON.stringify(note ? { note } : {}),
    }),
    onSuccess: () => invalidateDebtors(qc),
  });
};

export type ReceiptRow = {
  kind: 'GENERAL' | 'DEBTOR' | 'CUSTOMER';
  id: string; number: string; date: string; payer: string;
  moneyAccount: string; totalSen: number; status: string;
  debtorId?: string; notes?: string | null;
  soRef?: string | null; soCustomerSoNo?: string | null;
  /** CUSTOMER rows (Conts, backend conts/customer-money.ts): one per official receipt, so `number` is the receipt's;
      `statusLabel` is the words to show; the row opens its order (`soDocNo`), or its invoice when it names no order. */
  statusLabel?: string; docNo?: string | null; soDocNo?: string | null; invoiceId?: string | null;
};
export const useReceipts = (month?: string) => baseQuery<{ month: string | null; receipts: ReceiptRow[] }>(
  ['receipts', month ?? 'all'], `/receipts${month ? `?month=${month}` : ''}`,
);
export const useCreateReceipt = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: {
      payerName: string; receiptDate?: string; bankAccountCode: string; notes?: string; idempotencyKey?: string;
      lines: Array<{ description?: string; creditAccountCode: string; amountSen: number }>;
    }) => authedFetch<{ ok: boolean; receipt: { receiptNumber: string; totalSen: number } }>(
      `/receipts`, idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) }),
    ),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['receipts'] }); },
  });
};
export const useVoidReceipt = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch(`/receipts/${id}/void`, { method: 'POST' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['receipts'] }); },
  });
};
export type ReceiptDetail = {
  receipt: { id: string; receipt_number: string; payer_name: string; receipt_date: string; bank_account_code: string; total_sen: number; status: string; notes: string | null };
  lines: Array<{ id: string; line_no: number; description: string | null; credit_account_code: string; amount_sen: number; project_id?: number | null; unit_id?: string | null }>;
};
export const useReceiptDetail = (id: string | null) => useQuery({
  queryKey: ['receipt-detail', id],
  enabled: !!id,
  queryFn: () => authedFetch<ReceiptDetail>(`/receipts/${id}`),
});
export const useUpdateReceipt = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: {
      id: string; payerName?: string; receiptDate?: string; bankAccountCode?: string; notes?: string | null;
      lines?: Array<{ description?: string; creditAccountCode: string; amountSen: number }>;
    }) => authedFetch<{ ok: boolean; reposted: boolean; jeNo: string; receipt: { receiptNumber: string; totalSen: number; receiptDate: string } }>(
      `/receipts/${id}`, { method: 'PATCH', body: JSON.stringify(body) },
    ),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['receipts'] });
      void qc.invalidateQueries({ queryKey: ['receipt-detail', vars.id] });
    },
  });
};
