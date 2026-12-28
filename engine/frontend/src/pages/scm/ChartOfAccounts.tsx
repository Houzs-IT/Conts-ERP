// ----------------------------------------------------------------------------
// ChartOfAccounts — the maintenance page at /scm/chart-of-accounts.
//
// The owner's selective sharing (2026-09-02): 我要做选择性公用是因为往后可能会
// 在加公司，所以要可以公用，可能类似recon setup 我tick 后选择这个公司要不要用.
// One tree of every account any company carries, a TICK COLUMN PER COMPANY —
// tick = that company uses it (the row is instantiated from the master
// definition, parent riding along), untick = it does not (children cascade
// off, after a confirm). A future company is a new column, never a new
// spreadsheet exercise.
//
// The Upload button takes the accountant's AutoCount export (xlsx) straight
// from disk: codes (digit and letter series), two-tier indentation → parent,
// section headings → account_type, Special Acc Type → acc_money (SBK/SCH).
// Rows are pre-classified shared vs company-specific (banks, cash, related-
// party loans, directors, HP/borrowings stay home); the tick columns are
// where a person adjusts afterwards. The file itself never enters the repo.
// ----------------------------------------------------------------------------

import { Fragment, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { Button } from '@2990s/design-system';
import {
  useChartUnion, useChartTick, useChartImport, useChartImportMatch,
  useChartRename, useChartUpdate, useChartDelete, useChartCreate, isControlSpecial,
  type ChartRow, type ChartImportRow, type AccountSection,
} from '../../vendor/scm/lib/accounting-queries';
import { useAuth as useHouzsAuth } from '../../auth/AuthContext';
import { HOUZS_COMPANY_CODE, defaultBrandingForCompany, shortCompanyName } from '../../lib/branding';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import styles from './SalesOrderDetail.module.css';
import { PageHeader } from '../../components/Layout';

const ICON = { size: 16, strokeWidth: 1.75 } as const;
/** A company's column says the company, not its code: the code HOUZS is The Conts (W6-29). */
export const companyLabel = (code: string): string =>
  (code === HOUZS_COMPANY_CODE || code === '2990' ? shortCompanyName(defaultBrandingForCompany(code).companyName) : code);

/* ── The AutoCount export, parsed (the scan page's discipline) ───────────── */

/* Four characters after the dash, or more for a customer or supplier whose running number grew (301-M1000). */
const CODE_RE = /^(\s*)(\d{3}-[A-Za-z0-9]{4,})\s*$/;

/* The section headings → type map is NOT written here: the server hands the
   vocabulary down (GET /accounting/chart `sections`, one home in backend
   lib/account-sections.ts) and the parser takes it as an argument, so the
   import, the page headers and the Section pickers can never disagree. */

/* Company-specific by nature: banks and cash are THIS company's accounts
   (SBK/SCH), and the related-party/director/HP/borrowing series name real
   counterparties of one company. Everything else defaults to shared — the
   tick columns are where a person narrows afterwards. */
const isExclusive = (code: string, special: string): boolean =>
  ['SBK', 'SCH'].includes(special) || /^(350|351|430|450|451|460|406)-/.test(code);

/* Conts (finance, 22 Oct 2026): a customer (SDR) or supplier (SCR) sub-account of AutoCount is a party under its
   control, not an account — the ledger posts to the control and names the party on the line. */
export type ParsedParty = { code: string; name: string; controlCode: string; kind: 'DEBTOR' | 'CREDITOR' };
/** error: why the file is not read at all (nothing else is filled then). */
export type ParsedChart = { rows: ChartImportRow[]; parties: ParsedParty[]; sections: string[]; unknownSections: string[]; error: string | null };

const PARTY_KIND: Partial<Record<string, ParsedParty['kind']>> = { SDR: 'DEBTOR', SCR: 'CREDITOR' };

/** Where the name and the special type sit. Houzs's export has them in columns 1 and 8; the Conts export in 3 and 16,
    under a "Description" header and a "Special Acc Type" label (on the header row or the row above). */
function columnsOf(grid: unknown[][]): { name: number; special: number; header: boolean } {
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
  /* "Acc. No.", "Acc No", "Account No." — the spellings an export can carry. */
  const at = grid.findIndex((r) => /^acc(ount)?\.?\s*no\.?$/.test(norm(r[0])));
  if (at < 0) return { name: 1, special: 8, header: false };
  const name = grid[at]!.findIndex((v) => norm(v) === 'description');
  const label = [grid[at]!, grid[at - 1] ?? []].map((r) => r.findIndex((v) => norm(v) === 'special acc type')).find((i) => i >= 0);
  if (label === undefined) return { name: name >= 0 ? name : 1, special: 8, header: true };
  /* The label is a merged cell: the codes sit under it or one column to its right. Take the column that holds them. */
  const codes = (i: number) => grid.filter((r) => CODE_RE.test(String(r[0] ?? '')) && /^[A-Z]{2,4}$/.test(String(r[i] ?? '').trim())).length;
  return { name: name >= 0 ? name : 1, special: codes(label + 1) > codes(label) ? label + 1 : label, header: true };
}

export function parseChartXlsx(wb: XLSX.WorkBook, known: ReadonlyArray<AccountSection>): ParsedChart {
  const sheet = wb.Sheets[wb.SheetNames[0]!];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet!, { header: 1, raw: false });
  const col = columnsOf(grid);
  /* Without its header a Conts export (names in column 3) would read the old way: every name lost, every customer
     a sub-account of its control. Refuse it rather than guess. */
  if (!col.header && grid.some((r) => CODE_RE.test(String(r[0] ?? '')) && !String(r[1] ?? '').trim() && String(r[3] ?? '').trim())) {
    return { rows: [], parties: [], sections: [], unknownSections: [], error: 'The "Acc. No." header row is missing, so the columns cannot be told apart. Export the chart from AutoCount again with its header.' };
  }
  const typeOf = new Map(known.map((s) => [s.section, s.type]));
  const rows: ChartImportRow[] = [];
  const parties: ParsedParty[] = [];
  const sections: string[] = [];
  const unknownSections: string[] = [];
  let section = '';
  const prevByDepth: Record<number, string> = {};
  /* The level is the indent's rank among the widths the file uses, not its width / 4: AutoCount indents its three
     levels by 0, 4 and 6 spaces, and width / 4 read the third as the second (chew, 17 Nov 2026: the chart came in two
     levels deep). */
  const widths = [...new Set(grid.map((r) => String(r[0] ?? '').match(CODE_RE)?.[1]?.length).filter((w): w is number => w != null))].sort((x, y) => x - y);
  for (const r of grid) {
    const c0 = String(r[0] ?? '');
    const m = c0.match(CODE_RE);
    if (!m) {
      const label = c0.trim().toUpperCase();
      /* Section headings are short single-cell lines. The company letterhead
         and page furniture are not sections. */
      if (label && r.length <= 2 && !label.includes('ACC')
        && !label.includes('SDN') && !label.includes('BHD') && !label.includes('PAGE')) {
        section = label;
        sections.push(label);
        if (!typeOf.has(label)) unknownSections.push(label);
      }
      continue;
    }
    const depth = widths.indexOf(m[1]!.length);
    const code = m[2]!;
    const special = r[col.special] != null ? String(r[col.special]).trim().toUpperCase() : '';
    const name = String(r[col.name] ?? '').trim() || code;
    const kind = PARTY_KIND[special];
    if (kind) {
      /* Its control is the account above it in AutoCount's tree; one with none above takes its series' control. */
      const controlCode = depth > 0 ? (prevByDepth[depth - 1] ?? `${code.slice(0, 3)}-0000`) : `${code.slice(0, 3)}-0000`;
      parties.push({ code, name, controlCode, kind });
      continue;
    }
    prevByDepth[depth] = code;
    rows.push({
      code,
      name,
      accountType: typeOf.get(section) ?? 'EXPENSE',
      section: typeOf.has(section) ? section : null,
      parentCode: depth > 0 ? (prevByDepth[depth - 1] ?? null) : null,
      accMoney: special === 'SBK' || special === 'SCH',
      specialType: special || null,
      shared: !isExclusive(code, special),
    });
  }
  return { rows, parties, sections, unknownSections, error: null };
}

/* ── The tree order: parents first, children under them ──────────────────── */
function treeOrder(accounts: ChartRow[]): ChartRow[] {
  const byParent = new Map<string | null, ChartRow[]>();
  for (const a of accounts) {
    const list = byParent.get(a.parentCode) ?? [];
    list.push(a);
    byParent.set(a.parentCode, list);
  }
  for (const list of byParent.values()) list.sort((x, y) => x.code.localeCompare(y.code));
  const out: ChartRow[] = [];
  const walk = (parent: string | null) => {
    for (const a of byParent.get(parent) ?? []) {
      out.push(a);
      walk(a.code);
    }
  };
  walk(null);
  /* Orphans (parent not in the union — should not happen, but a broken tree
     must still RENDER) trail at the end rather than vanishing. */
  const seen = new Set(out.map((a) => a.code));
  for (const a of accounts) if (!seen.has(a.code)) out.push(a);
  return out;
}

const TYPE_TONE: Record<string, string> = {
  ASSET: 'var(--coa-asset, #2F5D4F)', LIABILITY: 'var(--coa-liability, #B06000)', EQUITY: 'var(--coa-equity, #4A4A8A)',
  INCOME: 'var(--coa-income, #16695f)', EXPENSE: 'var(--coa-expense, #8A3B3B)', // embed.css re-points these on night
};

/* The shelf for a row the server has not sectioned (predates the migration). */
const UNSECTIONED = 'UNSECTIONED';

export const ChartOfAccounts = () => {
  const askConfirm = useConfirm();
  const notify = useNotify();
  const { can } = useHouzsAuth();
  const canManage = can('scm.payment_voucher.post');

  const unionQ = useChartUnion();
  const tick = useChartTick();
  const doImport = useChartImport();
  const doRename = useChartRename();
  const doUpdate = useChartUpdate();
  const doDelete = useChartDelete();
  const doCreate = useChartCreate();
  const fileRef = useRef<HTMLInputElement>(null);

  const companies = unionQ.data?.companies ?? [];
  const accounts = useMemo(() => treeOrder(unionQ.data?.accounts ?? []), [unionQ.data]);
  const sections = useMemo(() => unionQ.data?.sections ?? [], [unionQ.data]);

  /* ── The AutoCount tree (owner 2026-09-06: 每个 account type 的 header):
     one header row per SECTION in the server's order, the accounts of that
     section as a tree beneath it. A row whose section the server does not
     know (older than the migration) trails under UNSECTIONED rather than
     vanishing — a chart that hides an account is worse than one with an
     odd shelf. */
  const sectioned = useMemo(() => {
    const all = unionQ.data?.accounts ?? [];
    const groups = new Map<string, ChartRow[]>();
    const names = new Set(sections.map((s) => s.section));
    for (const a of all) {
      const key = a.section && names.has(a.section) ? a.section : UNSECTIONED;
      const list = groups.get(key) ?? [];
      list.push(a);
      groups.set(key, list);
    }
    const out: Array<{ section: string; type: string; rows: ChartRow[] }> = [];
    for (const s of sections) {
      const rows = groups.get(s.section);
      if (rows && rows.length > 0) out.push({ section: s.section, type: s.type, rows: treeOrder(rows) });
    }
    const rest = groups.get(UNSECTIONED);
    if (rest && rest.length > 0) out.push({ section: UNSECTIONED, type: '', rows: treeOrder(rest) });
    return out;
  }, [unionQ.data, sections]);
  const [foldedSections, setFoldedSections] = useState<Set<string>>(new Set());
  const toggleSection = (section: string) => {
    setFoldedSections((prev) => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section); else next.add(section);
      return next;
    });
  };
  const [parsed, setParsed] = useState<ParsedChart | null>(null);
  /* Conts: the ERP's suppliers and which AutoCount creditor each one is (supplier id → creditor code; '' = keep it as
     it is). Proposed by the server from the names, changed here by finance before the import. */
  const [erpSuppliers, setErpSuppliers] = useState<{ id: string; code: string; name: string }[]>([]);
  const [supplierPick, setSupplierPick] = useState<Record<string, string>>({});
  const doMatch = useChartImportMatch();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  /* 快速模式 — session-only, never persisted: every visit starts with the
     confirms back on (see the toggle's comment in the header). */
  const [quickMode, setQuickMode] = useState(false);

  /* ── 展开/收缩 (owner point 4): fold a header, its whole subtree hides. ── */
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const parentOf = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const a of accounts) m.set(a.code, a.parentCode);
    return m;
  }, [accounts]);
  /* Depth per code — the indent must STEP with the level (owner 2026-09-04:
     父子account 不清楚; the old indent was a has-parent boolean, so a
     grandchild sat as shallow as its parent). Same 6-level cap as isHidden. */
  const depthOf = useMemo(() => {
    const m = new Map();
    for (const a of accounts) {
      let d = 0;
      let cursor = a.parentCode ?? null;
      while (cursor && d < 6) { d += 1; cursor = parentOf.get(cursor) ?? null; }
      m.set(a.code, d);
    }
    return m;
  }, [accounts, parentOf]);
  /* Other income = anything hanging under 700-0000 — the owner's one-header
     split (2026-09-04: other income 我想挂在 700-0000; 就做一个 header 分类).
     DERIVED from the tree, never a second stored flag, so the badge can't
     contradict where the account actually hangs. Not under it = 正常生意
     income, deliberately unlabelled (别乱分类). */
  const OTHER_INCOME_HEADER = '700-0000';
  const isOtherIncome = (code: string): boolean => {
    let cursor: string | null = code;
    for (let d = 0; cursor && d < 7; d += 1) {
      if (cursor === OTHER_INCOME_HEADER) return true;
      cursor = parentOf.get(cursor) ?? null;
    }
    return false;
  };
  const isHidden = (code: string): boolean => {
    let cursor = parentOf.get(code) ?? null;
    for (let depth = 0; cursor && depth < 6; depth += 1) {
      if (folded.has(cursor)) return true;
      cursor = parentOf.get(cursor) ?? null;
    }
    return false;
  };
  const toggleFold = (code: string) => {
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code); else next.add(code);
      return next;
    });
  };

  /* ── 拖动改父户 (the owner, 2026-09-03: 我希望可以拖动式 put account under
     别的 account). Drop A onto B → confirm → B becomes A's header. The moved
     account keeps its GL (lines hang on its own code); the SERVER holds the
     rule — a target with postings or references refuses (父户不记账), same
     type only, no cycles — and its sentence lands in the dialog on refusal. */
  const [dragCode, setDragCode] = useState<string | null>(null);
  const onDropInto = async (target: ChartRow) => {
    const src = dragCode;
    setDragCode(null);
    if (!src || src === target.code) return;
    const srcRow = accounts.find((x) => x.code === src);
    if (!srcRow || (srcRow.parentCode ?? '') === target.code) return;
    const ok = await askConfirm({
      title: `Move ${src} under ${target.code}?`,
      body: `${srcRow.name} → under ${target.name}. A target that carries postings or references refuses (a header account never books); the move itself never touches the GL.`,
      confirmLabel: 'Move',
    });
    if (!ok) return;
    try {
      await doUpdate.mutateAsync({ code: src, parentCode: target.code });
    } catch (e) {
      void notify({ title: 'Move failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  /* ── 换节 (the owner, 2026-09-06: 你先帮我分类,然后我自己还能调动 — 用拖拉式).
     Drop a HEADER-level account on a section row → confirm → it and its
     subtree move there; the type follows the section (the server's rule),
     and the reports follow the section. A child is refused with its header
     named — 子户跟着 header 走. */
  const onDropIntoSection = async (section: string) => {
    const src = dragCode;
    setDragCode(null);
    if (!src || section === UNSECTIONED) return;
    const srcRow = accounts.find((x) => x.code === src);
    if (!srcRow || srcRow.section === section) return;
    if (srcRow.parentCode) {
      void notify({ title: `${src} is a child account`, body: `A child account follows its header — drag ${srcRow.parentCode} instead, or move ${src} to the root first.`, tone: 'error' });
      return;
    }
    const newType = sections.find((s) => s.section === section)?.type ?? srcRow.type;
    const kids = accounts.filter((x) => x.parentCode === src).length;
    const ok = await askConfirm({
      title: `Move ${src} to ${section}?`,
      body: `${srcRow.name}${kids > 0 ? ` and its ${kids} sub-account(s)` : ''} → ${section}${newType !== srcRow.type ? ` — the type changes ${srcRow.type} → ${newType}, and the statements follow the section` : ''}. The GL is untouched.`,
      confirmLabel: 'Move',
    });
    if (!ok) return;
    try {
      await doUpdate.mutateAsync({ code: src, section });
    } catch (e) {
      void notify({ title: 'Move failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  /* ── 改码/改名 (owner point 1): edit panel above the table. A changed code
     goes through the rename RPC (改码全账跟); name/type ride the update. ── */
  const [editing, setEditing] = useState<ChartRow | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editSection, setEditSection] = useState('');
  const [editParent, setEditParent] = useState('');
  const openEdit = (row: ChartRow) => {
    setEditing(row);
    setEditCode(row.code);
    setEditName(row.name);
    setEditSection(row.section ?? '');
    setEditParent(row.parentCode ?? '');
  };
  const saveEdit = async () => {
    if (!editing) return;
    const codeChanged = editCode.trim() !== editing.code;
    const nameChanged = editName.trim() !== editing.name;
    const sectionChanged = editSection !== '' && editSection !== (editing.section ?? '');
    const parentChanged = editParent.trim() !== (editing.parentCode ?? '');
    if (!codeChanged && !nameChanged && !sectionChanged && !parentChanged) { setEditing(null); return; }
    if (codeChanged) {
      const ok = await askConfirm({
        title: `Rename ${editing.code} → ${editCode.trim()}?`,
        body: 'The whole ledger follows the new code: every journal line, voucher, settlement link and role binding moves to the new code in one transaction — or none of it does.',
        confirmLabel: 'Rename everywhere',
      });
      if (!ok) return;
    }
    try {
      if (codeChanged) {
        const res = await doRename.mutateAsync({ oldCode: editing.code, newCode: editCode.trim() });
        const moved = Object.entries(res.moved).filter(([, n]) => Number(n) > 0)
          .map(([k, n]) => `${k}: ${n}`).join(', ');
        void notify({ title: `${editing.code} → ${editCode.trim()}`, body: moved ? `Moved — ${moved}.` : 'Renamed.', tone: 'info' });
      }
      if (nameChanged || sectionChanged || parentChanged) {
        await doUpdate.mutateAsync({
          code: codeChanged ? editCode.trim() : editing.code,
          ...(nameChanged ? { name: editName.trim() } : {}),
          ...(sectionChanged ? { section: editSection } : {}),
          ...(parentChanged ? { parentCode: editParent.trim() || null } : {}),
        });
      }
      setEditing(null);
    } catch (e) {
      void notify({ title: 'Save failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  /* ── 一个门开户 (owner 2026-09-03: 照理说应该维护 overall chart 罢了):
     the definition is created once, lands in every ticked company, parent
     chain riding along per company. ── */
  const [addingNew, setAddingNew] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newSection, setNewSection] = useState('');
  const [newParent, setNewParent] = useState('');
  const [newMoney, setNewMoney] = useState(false);
  const [newSpecial, setNewSpecial] = useState('');
  const [depOn, setDepOn] = useState(true);
  const [depCode, setDepCode] = useState('');
  const [depName, setDepName] = useState('');
  const [newCompanies, setNewCompanies] = useState<Set<number>>(new Set());
  const openAdd = () => {
    setAddingNew(true);
    setNewCode(''); setNewName(''); setNewSection(''); setNewParent(''); setNewMoney(false);
    setNewSpecial(''); setDepOn(true); setDepCode(''); setDepName('');
    setNewCompanies(new Set(companies.map((co) => co.id)));
  };
  /* His chart's own SFA/SAD convention: the twin is the asset's code with the
     last digit +5 (201-1000 → 201-1005), named ACCUM. DEPRN. - <asset>. */
  const deriveDep = (assetCode: string, assetName: string) => {
    const m = /^(\d{3}-\d{3})(\d)$/.exec(assetCode.trim());
    setDepCode(m && Number(m[2]) < 5 ? `${m[1]}${Number(m[2]) + 5}` : '');
    setDepName(assetName.trim() ? `ACCUM. DEPRN. - ${assetName.trim()}` : '');
  };
  const pickSpecial = (sp: string) => {
    setNewSpecial(sp);
    if (sp === 'SBK' || sp === 'SCH') setNewMoney(true);
    if (sp === 'SFA') deriveDep(newCode, newName);
  };
  const saveNew = async () => {
    try {
      const withDep = newSpecial === 'SFA' && depOn && depCode.trim() && depName.trim();
      const res = await doCreate.mutateAsync({
        code: newCode.trim(),
        name: newName.trim(),
        section: newSection,
        parentCode: newParent.trim() || null,
        accMoney: newMoney,
        ...(newSpecial ? { specialType: newSpecial } : {}),
        ...(withDep ? { depreciation: { code: depCode.trim(), name: depName.trim() } } : {}),
        companyIds: [...newCompanies],
      });
      setAddingNew(false);
      void notify({
        title: `${res.code} created`,
        body: `Live in ${res.companies.length} company(ies)${newParent.trim() ? ` under ${newParent.trim()}` : ''}${res.depreciationCode ? ` — depreciation twin ${res.depreciationCode} created beside it` : ''}. Adjust the ticks any time.`,
        tone: 'info',
      });
    } catch (e) {
      void notify({ title: 'Create failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  /* ── 删除 (owner point 2): only a never-used code dies; the server names
     every holdout otherwise — that sentence goes straight to the dialog. ── */
  const onDelete = async (row: ChartRow) => {
    /* Quick mode goes straight through — safely: the SERVER's 11-probe guard
       still refuses any account with a record or reference anywhere, so the
       only thing a stray click can delete is a never-used code. */
    if (!quickMode) {
      const ok = await askConfirm({
        title: `Delete ${row.code} · ${row.name}?`,
        body: 'Only an account with NO transactions and NO references anywhere can be deleted — otherwise untick it instead. This removes it from every company.',
        confirmLabel: 'Delete',
      });
      if (!ok) return;
    }
    try {
      await doDelete.mutateAsync(row.code);
      void notify({ title: `${row.code} deleted`, body: 'It existed in no ledger — gone from every company.', tone: 'info' });
    } catch (e) {
      void notify({ title: 'Cannot delete', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  const onTick = async (companyId: number, row: ChartRow, next: boolean) => {
    if (!next) {
      const kids = accounts.filter((a) => a.parentCode === row.code && a.perCompany[companyId]?.active);
      /* Quick mode silences the LEAF untick only — a header sweep still
         asks, whatever the toggle says (its children do not come back by
         re-ticking the header). */
      if (!quickMode || kids.length > 0) {
        const ok = await askConfirm({
          title: `Untick ${row.code} for ${companyLabel(companies.find((c) => c.id === companyId)?.code ?? String(companyId))}?`,
          body: kids.length > 0
            ? `This is a header — its ${kids.length} active sub-account(s) go off with it.`
            : 'The account is kept (history stays); it just stops being offered in this company.',
          confirmLabel: 'Untick',
        });
        if (!ok) return;
      }
    }
    setBusyKey(`${companyId}:${row.code}`);
    try {
      await tick.mutateAsync({ companyId, code: row.code, active: next });
    } catch (e) {
      void notify({ title: 'Tick failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    } finally {
      setBusyKey(null);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const p = parseChartXlsx(wb, sections);
      if (p.error) {
        void notify({ title: 'Could not read the file', body: p.error, tone: 'error' });
        return;
      }
      if (p.rows.length === 0) {
        void notify({ title: 'Nothing to import', body: 'No account codes were found in the file — is this the AutoCount chart export?', tone: 'error' });
        return;
      }
      /* The pairing comes first: shown before it, an import could add HOOKKA a second time under its AutoCount code. */
      let suppliersHere: { id: string; code: string; name: string }[] = [];
      let pick: Record<string, string> = {};
      if (p.parties.some((x) => x.kind === 'CREDITOR')) {
        try {
          const m = await doMatch.mutateAsync({ companyId: 1, parties: p.parties });
          suppliersHere = m.suppliers.filter((x) => !p.parties.some((y) => y.kind === 'CREDITOR' && y.code === x.code));
          pick = Object.fromEntries(Object.entries(m.matches).map(([code, id]) => [id, code]));
        } catch (e) {
          void notify({ title: 'Could not pair the suppliers', body: `${e instanceof Error ? e.message : 'Something went wrong.'} Nothing was imported; try the file again.`, tone: 'error' });
          return;
        }
      }
      setErpSuppliers(suppliersHere);
      setSupplierPick(pick);
      setParsed(p);
    } catch (e) {
      void notify({ title: 'Could not read the file', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  const runImport = async () => {
    if (!parsed) return;
    try {
      const supplierMatches = Object.fromEntries(Object.entries(supplierPick).filter(([, code]) => code).map(([id, code]) => [code, id]));
      const res = await doImport.mutateAsync({ companyId: 1, rows: parsed.rows, parties: parsed.parties, supplierMatches });
      setParsed(null);
      const pr = res.parties;
      if (pr) {
        void notify({
          title: `${res.imported} account(s), ${pr.debtors} customer(s), ${pr.creditors} supplier(s) imported`,
          body: [
            pr.renamed > 0 ? `${pr.renamed} existing supplier(s) took their AutoCount code.` : '',
            pr.kept > 0 ? `${pr.kept} already there were kept as they are.` : '',
            pr.errors.length > 0 ? `Not imported: ${pr.errors.map((x) => `${x.code} (${x.error})`).join('; ')}` : '',
          ].filter(Boolean).join(' ') || 'Done.',
          tone: pr.errors.length > 0 ? 'error' : 'info',
        });
        return;
      }
      void notify({
        title: `${res.imported} account(s) imported`,
        body: res.shared > 0 && res.sharedTo.length > 0
          ? `${res.shared} shared row(s) copied to ${res.sharedTo.length} other company(ies); the rest stay HOUZS-only. Adjust any tick below.`
          : 'Adjust the ticks below.',
        tone: 'info',
      });
    } catch (e) {
      void notify({ title: 'Import failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  const exclusiveRows = parsed?.rows.filter((r) => !r.shared) ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Finance"
        title="Chart of accounts"
        actions={canManage ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            <button
              type="button"
              onClick={openAdd}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--c-orange)', fontWeight: 600, cursor: 'pointer', fontSize: 'var(--fs-13)', background: 'none', border: 'none', padding: 0 }}
            >
              <Plus {...ICON} /> Add account
            </button>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--c-orange)', fontWeight: 600, cursor: 'pointer', fontSize: 'var(--fs-13)' }}>
              <Upload {...ICON} /> Upload AutoCount chart
              <input ref={fileRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }}
                onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {/* 快速模式 (owner 2026-09-04, mid tidy-up: tick 和 untick 的可以
                做到就不要 pop out notice 吗? delete 同理, 就 for 先阶段…过后
                这个 function 还是要有). The toggle IS the "afterwards": it
                resets to OFF on every visit (his 默认都是要弹的), so the
                confirms return by themselves — no second change needed. ON
                skips the confirm for LEAF unticks and deletes only; a HEADER
                untick still asks (it sweeps the children, and re-ticking the
                header does not bring them back), and the server's delete
                guard still refuses any account with records. */}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 'var(--fs-13)', color: quickMode ? 'var(--c-festive-b, #B8331F)' : 'var(--fg-muted)', fontWeight: 600 }}>
              <input type="checkbox" checked={quickMode}
                aria-label="Quick mode — untick and delete without confirms"
                onChange={(e) => setQuickMode(e.target.checked)}
                style={{ width: 14, height: 14, accentColor: 'var(--c-festive-b, #B8331F)' }} />
              ⚡ Quick mode · no confirmation
            </label>
          </div>
        ) : undefined}
      />

      <datalist id="chart-parent-codes">
        {accounts.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
      </datalist>

      {addingNew && (
        <section className={`${styles.card} coa-card`}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>New account</h2>
          </div>
          <div className={styles.cardBody} style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'flex-end', fontSize: 'var(--fs-13)' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Code (NNN-XXXX)</span>
              <input value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="305-0010"
                style={{ fontFamily: 'var(--font-mono)', padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6, width: 130 }} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 220px' }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Name</span>
              <input value={newName} onChange={(e) => setNewName(e.target.value)}
                style={{ padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6 }} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Section — sets the type</span>
              <select value={newSection} onChange={(e) => setNewSection(e.target.value)} aria-label="New account section"
                style={{ padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6 }}>
                <option value="">— section —</option>
                {sections.map((s) => <option key={s.section} value={s.section}>{s.section} · {s.type}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Parent (optional — a child account takes its header's section)</span>
              <input value={newParent} onChange={(e) => setNewParent(e.target.value)} list="chart-parent-codes" placeholder="305-0000"
                style={{ fontFamily: 'var(--font-mono)', padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6, width: 150 }} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Special type</span>
              <select value={newSpecial} onChange={(e) => pickSpecial(e.target.value)} aria-label="Special type"
                style={{ padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6 }}>
                <option value="">— none —</option>
                <option value="SBK">SBK · Bank</option>
                <option value="SCH">SCH · Cash</option>
                <option value="SOP">SOP · E-wallet / other</option>
                <option value="SFA">SFA · Fixed asset (with depreciation pair)</option>
                <option value="SAD">SAD · Accumulated depreciation</option>
                <option value="SRE">SRE · Retained earning</option>
                <option value="SDP">SDP · Deferred</option>
                <option value="SOS">SOS · Opening stock</option>
                <option value="SCS">SCS · Closing stock</option>
                <option value="SDC">SDC · Debtor control (posted by the module)</option>
                <option value="SCC">SCC · Creditor control (posted by the module)</option>
                <option value="SBS">SBS · Stock control (posted by the module)</option>
              </select>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={newMoney} onChange={(e) => setNewMoney(e.target.checked)} />
              money (bank/cash/wallet)
            </label>
            {newSpecial === 'SFA' && (
              <div style={{ flexBasis: '100%', display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'flex-end', padding: 'var(--space-2)', border: '1px dashed var(--border-weak, #d8d5cd)', borderRadius: 8 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={depOn} onChange={(e) => setDepOn(e.target.checked)} />
                  Also open the depreciation account (SAD)
                </label>
                {depOn && (<>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Depreciation code</span>
                    <input value={depCode} onChange={(e) => setDepCode(e.target.value)} aria-label="Depreciation code"
                      style={{ fontFamily: 'var(--font-mono)', padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6, width: 130 }} />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 240px' }}>
                    <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Depreciation name</span>
                    <input value={depName} onChange={(e) => setDepName(e.target.value)} aria-label="Depreciation name"
                      style={{ padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6 }} />
                  </label>
                  <Button variant="ghost" size="sm" onClick={() => deriveDep(newCode, newName)}>
                    Fill by convention (+5 / ACCUM. DEPRN.)
                  </Button>
                </>)}
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              {companies.map((co) => (
                <label key={co.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="checkbox"
                    aria-label={`new account for ${co.code}`}
                    checked={newCompanies.has(co.id)}
                    onChange={(e) => setNewCompanies((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(co.id); else next.delete(co.id);
                      return next;
                    })}
                  />
                  {companyLabel(co.code)}
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <Button variant="primary" size="sm" onClick={() => void saveNew()}
                disabled={doCreate.isPending || !newCode.trim() || !newName.trim() || !newSection || newCompanies.size === 0}>
                {doCreate.isPending ? 'Creating…' : 'Create'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setAddingNew(false)} disabled={doCreate.isPending}>
                Cancel
              </Button>
            </div>
          </div>
        </section>
      )}

      {parsed && (
        <section className={`${styles.card} coa-card`}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Ready to import</h2>
          </div>
          <div className={styles.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', fontSize: 'var(--fs-13)' }}>
            <div>
              {parsed.rows.length} account(s) read · {parsed.rows.length - exclusiveRows.length} will be SHARED to every company ·{' '}
              {exclusiveRows.length} stay HOUZS-only (banks, cash, related-party loans, directors, HP/borrowings).
            </div>
            {parsed.parties.length > 0 && (
              <div data-testid="chart-import-parties">
                {parsed.parties.filter((x) => x.kind === 'DEBTOR').length} customer(s) and {parsed.parties.filter((x) => x.kind === 'CREDITOR').length} supplier(s)
                {' '}come in as names under their control, not as accounts.
              </div>
            )}
            {erpSuppliers.length > 0 && (
              <div>
                <b>Suppliers already in the system</b> — choose the AutoCount supplier each one is, so it takes that code:
                <table style={{ marginTop: 6, borderCollapse: 'collapse', fontSize: 'var(--fs-13)' }}>
                  <tbody>
                    {erpSuppliers.map((sup) => (
                      <tr key={sup.id} style={{ borderTop: '1px solid var(--line)' }}>
                        <td style={{ padding: '4px 8px' }}>{sup.code} · {sup.name}</td>
                        <td style={{ padding: '4px 8px' }}>
                          <select aria-label={`AutoCount supplier for ${sup.code}`} value={supplierPick[sup.id] ?? ''}
                            onChange={(e) => setSupplierPick((cur) => ({ ...cur, [sup.id]: e.target.value }))}>
                            <option value="">Keep as it is</option>
                            {parsed.parties.filter((x) => x.kind === 'CREDITOR')
                              .filter((x) => x.code === supplierPick[sup.id] || !Object.values(supplierPick).includes(x.code))
                              .map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {parsed.unknownSections.length > 0 && (
              <div style={{ color: 'var(--c-festive-b, #B8331F)' }}>
                Unknown section(s) fell back to EXPENSE: {parsed.unknownSections.join(', ')} — check them after import.
              </div>
            )}
            <details>
              <summary style={{ cursor: 'pointer' }}>The HOUZS-only list ({exclusiveRows.length})</summary>
              <div style={{ maxHeight: 220, overflowY: 'auto', marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-12)' }}>
                {exclusiveRows.map((r) => <div key={r.code}>{r.code} · {r.name}</div>)}
              </div>
            </details>
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <Button variant="primary" size="sm" onClick={() => void runImport()} disabled={doImport.isPending}>
                {doImport.isPending ? 'Importing…' : `Import ${parsed.rows.length} accounts${parsed.parties.length > 0 ? ` and ${parsed.parties.length} customers and suppliers` : ''}`}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setParsed(null)} disabled={doImport.isPending}>
                Cancel
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Edit is a POP-OUT (owner 2026-09-04, third round on this panel:
          edit 不能做成一个 pop out 出来 edit? — a dialog appears wherever you
          are, the list never moves). Backdrop deliberately does NOT close:
          a stray click must not eat a half-typed rename; Cancel is the way
          out. Styling mirrors ConfirmDialog's backdrop/card so the two read
          as one family. */}
      {editing && (
        <div role="presentation"
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.28)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 'var(--space-4)' }}>
        <section role="dialog" aria-label={`Edit ${editing.code}`} className={`${styles.card} coa-card`}
          style={{ width: 'min(560px, 95vw)', boxShadow: 'var(--shadow-3, 0 18px 48px rgba(0,0,0,0.25))' }}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Edit {editing.code}</h2>
          </div>
          <div className={styles.cardBody} style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'flex-end', fontSize: 'var(--fs-13)' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Code — the whole ledger follows a new code</span>
              <input value={editCode} onChange={(e) => setEditCode(e.target.value)}
                style={{ fontFamily: 'var(--font-mono)', padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6, width: 130 }} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 240px' }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Name</span>
              <input value={editName} onChange={(e) => setEditName(e.target.value)}
                style={{ padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6 }} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Section — sets the type{editing.parentCode ? ' (a child account follows its header)' : ''}</span>
              <select value={editSection} onChange={(e) => setEditSection(e.target.value)} aria-label="Edit section"
                disabled={editing.parentCode != null}
                style={{ padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6 }}>
                {!editSection && <option value="">— section —</option>}
                {sections.map((s) => <option key={s.section} value={s.section}>{s.section} · {s.type}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>Under (parent — blank = top level)</span>
              <input value={editParent} onChange={(e) => setEditParent(e.target.value)} list="chart-parent-codes" aria-label="Edit parent"
                style={{ fontFamily: 'var(--font-mono)', padding: '6px 8px', border: '1px solid var(--border-weak, #d8d5cd)', borderRadius: 6, width: 150 }} />
            </label>
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <Button variant="primary" size="sm" onClick={() => void saveEdit()} disabled={doRename.isPending || doUpdate.isPending}>
                {doRename.isPending || doUpdate.isPending ? 'Saving…' : 'Save'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setEditing(null)} disabled={doRename.isPending || doUpdate.isPending}>
                Cancel
              </Button>
            </div>
          </div>
        </section>
        </div>
      )}

      <section className={`${styles.card} coa-card`}>
        <div className={styles.cardHeader}>
          <h2 className={styles.cardTitle}>Every account, every company</h2>
          <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
            tick = the company uses it · unticking a header takes its children · headers never book
          </span>
        </div>
        {/* The LIST scrolls inside the card, not the page (owner 2026-09-04:
            按 edit 时要跑回上去 / 往下滑时看不到 header). With the page short,
            the Edit/Add panels above this card stay in sight wherever you are
            in the list — press ✎ on row 400 and the panel is right there, and
            saving leaves the list where you were. And a scroll container of
            its OWN is what lets the header row stick: .card carries
            overflow:hidden (its rounded corners), which would swallow a
            page-scroll sticky. */}
        <div className={styles.cardBody} style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: 'calc(100vh - 260px)', padding: 0 }}>
          {unionQ.isLoading && <div style={{ fontSize: 'var(--fs-13)' }}>Loading the chart…</div>}
          {unionQ.error != null && (
            <div className={styles.bannerWarn}>
              Failed to load the chart. {unionQ.error instanceof Error ? unionQ.error.message : ''}
            </div>
          )}
          {!unionQ.isLoading && accounts.length === 0 && (
            <div style={{ fontSize: 'var(--fs-13)', color: 'var(--fg-muted)' }}>
              No accounts yet — upload the AutoCount chart to begin.
            </div>
          )}
          {accounts.length > 0 && (
            <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%', fontSize: 'var(--fs-13)' }}>
              <thead>
                {/* Sticky INSIDE the card's scroll (see the cardBody note).
                    Solid background + inset shadow instead of the old tr
                    border — a border on the <tr> does not travel with sticky
                    cells, the shadow does. borderCollapse SEPARATE, not
                    collapse: Chromium offsets sticky th cells under collapsed
                    borders, which is the strip the owner called 不好看. */}
                <tr style={{ textAlign: 'left' }}>
                  {(() => {
                    const stickyTh = {
                      position: 'sticky' as const, top: 0, zIndex: 5,
                      background: 'var(--c-paper, #fff)',
                      boxShadow: 'inset 0 -1px var(--border-weak, #e3e1da)',
                      padding: '6px 8px',
                    };
                    return (
                      <>
                        <th style={stickyTh}>Code</th>
                        <th style={stickyTh}>Name</th>
                        <th style={stickyTh}>Type</th>
                        {companies.map((co) => (
                          <th key={co.id} style={{ ...stickyTh, textAlign: 'center' }}>{companyLabel(co.code)}</th>
                        ))}
                        {canManage && <th style={stickyTh} aria-label="actions" />}
                      </>
                    );
                  })()}
                </tr>
              </thead>
              <tbody>
                {sectioned.map((grp) => (
                  <Fragment key={grp.section}>
                    {/* The section row: AutoCount's header line. Fold it, or
                        drop an account on it to re-shelve (换节). */}
                    <tr
                      onDragOver={(e) => { if (canManage && dragCode) e.preventDefault(); }}
                      onDrop={(e) => { e.preventDefault(); void onDropIntoSection(grp.section); }}
                      style={{ background: 'var(--c-cream, #f5f1ea)' }}
                    >
                      <td colSpan={3 + companies.length + (canManage ? 1 : 0)} data-section={grp.section}
                          style={{ padding: '6px 8px', fontWeight: 700, letterSpacing: '0.04em', color: TYPE_TONE[grp.type] ?? 'inherit', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          aria-label={`${foldedSections.has(grp.section) ? 'Expand' : 'Collapse'} section ${grp.section}`}
                          onClick={() => toggleSection(grp.section)}
                          style={{ background: 'none', border: 'none', padding: 0, marginRight: 4, cursor: 'pointer', verticalAlign: 'middle', color: 'var(--fg-muted)' }}
                        >
                          {foldedSections.has(grp.section) ? <ChevronRight size={14} strokeWidth={2} /> : <ChevronDown size={14} strokeWidth={2} />}
                        </button>
                        {grp.section}
                        <span style={{ marginLeft: 8, fontWeight: 400, fontSize: 'var(--fs-11)', color: 'var(--fg-muted)' }}>
                          {grp.type ? `${grp.type} · ` : ''}{grp.rows.length}
                        </span>
                      </td>
                    </tr>
                    {!foldedSections.has(grp.section) && grp.rows.map((a) => {
                  const isParent = accounts.some((x) => x.parentCode === a.code);
                  if (isHidden(a.code)) return null;
                  const isControl = isControlSpecial(a.special);
                  const depth = depthOf.get(a.code) ?? 0;
                  return (
                    <tr
                      key={a.code}
                      draggable={canManage}
                      onDragStart={() => setDragCode(a.code)}
                      onDragOver={(e) => { if (canManage && dragCode && dragCode !== a.code) e.preventDefault(); }}
                      onDrop={(e) => { e.preventDefault(); void onDropInto(a); }}
                      style={{ borderBottom: '1px solid var(--border-weak, #f0eee8)', cursor: canManage ? 'grab' : undefined }}
                    >
                      <td style={{ padding: '4px 8px', fontFamily: 'var(--font-mono)', paddingLeft: 8 + depth * 22, fontWeight: isParent ? 700 : 400, whiteSpace: 'nowrap' }}>
                        {isParent ? (
                          <button
                            type="button"
                            aria-label={`${folded.has(a.code) ? 'Expand' : 'Collapse'} ${a.code}`}
                            onClick={() => toggleFold(a.code)}
                            style={{ background: 'none', border: 'none', padding: 0, marginRight: 4, cursor: 'pointer', verticalAlign: 'middle', color: 'var(--fg-muted)' }}
                          >
                            {folded.has(a.code) ? <ChevronRight size={14} strokeWidth={2} /> : <ChevronDown size={14} strokeWidth={2} />}
                          </button>
                        ) : (
                          <span style={{ display: 'inline-block', width: 18 }} />
                        )}
                        {a.code}
                      </td>
                      {/* The NAME steps with the level too — the eye scans
                          this column, and an all-flush name column is what
                          made the tree unreadable. └ marks a child; child
                          names sit a shade quieter than their header. */}
                      <td style={{ padding: '4px 8px', paddingLeft: 8 + depth * 22, fontWeight: isParent ? 700 : 400, color: depth > 0 && !isParent ? 'var(--fg-strong, #3a3a3a)' : undefined }}>
                        {depth > 0 && <span style={{ color: 'var(--fg-muted)', fontFamily: 'var(--font-mono)', marginRight: 6 }}>└</span>}
                        {a.name}
                        {a.accMoney && <span style={{ marginLeft: 6, fontSize: 'var(--fs-11)', color: 'var(--c-secondary-a, #2F5D4F)' }}>money</span>}
                        {isParent && <span style={{ marginLeft: 6, fontSize: 'var(--fs-11)', color: 'var(--fg-muted)' }}>header</span>}
                        {a.special != null && a.special !== '' && (
                          <span style={{ marginLeft: 6, fontSize: 'var(--fs-11)', fontFamily: 'var(--font-mono)', color: isControl ? 'var(--c-festive-b, #B8331F)' : 'var(--fg-muted)' }}>
                            {a.special}{isControl ? ' · control' : ''}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '4px 8px', fontSize: 'var(--fs-11)', color: TYPE_TONE[a.type] ?? 'inherit', whiteSpace: 'nowrap' }}>
                        {a.type}
                        {a.type === 'INCOME' && isOtherIncome(a.code) && (
                          <span style={{ color: 'var(--fg-muted)' }}> · Other</span>
                        )}
                      </td>
                      {companies.map((co) => {
                        const active = a.perCompany[co.id]?.active === true;
                        const key = `${co.id}:${a.code}`;
                        return (
                          <td key={co.id} style={{ padding: '4px 8px', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              aria-label={`${a.code} for ${co.code}`}
                              checked={active}
                              disabled={!canManage || busyKey === key || tick.isPending}
                              onChange={(e) => void onTick(co.id, a, e.target.checked)}
                              style={{ width: 15, height: 15, accentColor: 'var(--c-orange)' }}
                            />
                          </td>
                        );
                      })}
                      {canManage && (
                        <td style={{ padding: '4px 8px', whiteSpace: 'nowrap', textAlign: 'right' }}>
                          <button
                            type="button"
                            aria-label={`Edit ${a.code}`}
                            onClick={() => openEdit(a)}
                            style={{ background: 'none', border: 'none', padding: 2, cursor: 'pointer', color: 'var(--fg-muted)' }}
                          >
                            <Pencil size={14} strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${a.code}`}
                            onClick={() => void onDelete(a)}
                            disabled={doDelete.isPending}
                            style={{ background: 'none', border: 'none', padding: 2, cursor: 'pointer', color: 'var(--fg-muted)' }}
                          >
                            <Trash2 size={14} strokeWidth={1.75} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
};
