// ----------------------------------------------------------------------------
// /accounting — simple double-entry accounting layer (PR #36).
//
// Endpoints:
//   GET    /accounts                  — chart of accounts
//   GET    /journal-entries           — list (filter by date range / source)
//   GET    /journal-entries/:id       — one JE w/ lines
//   POST   /journal-entries           — create draft JE (lines included)
//   POST   /journal-entries/:id/post  — mark posted (trigger checks balance)
//   POST   /post/si/:invoiceNumber    — auto-post a SI: Dr AR, Cr Revenue
//   POST   /post/pi/:invoiceNumber    — auto-post a PI: Dr Inventory, Cr AP
//   GET    /gl                        — flat GL stream (v_gl_entries)
//   GET    /balances                  — running account balances (v_account_balances)
//   GET    /ar-aging                  — debtor aging from the books (conts/aging-routes.ts)
//   GET    /ap-aging                  — creditor aging from the books (conts/aging-routes.ts)
//
// Note: this is intentionally minimal — single legal entity, single currency.
// ERPNext-style chart hierarchy + cost centres are deferred.
// ----------------------------------------------------------------------------

import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { escapeForOr } from '../lib/postgrest-search';
import { postSiRevenue } from '../lib/post-si-revenue';
import { MIGRATED_NO_GL_MESSAGE } from '../lib/migrated-chain';

/* Conts, migration 0136: an opening invoice or bill posts nothing itself. */
const OPENING_NO_GL_MESSAGE = 'An opening balance: its amount is in the opening journal already, so no journal entry was written. Payments against it post as usual.';
import { chunkIn, paginateAll } from '../lib/paginate-all';
import { safeRate, toMyrSen } from '../lib/fx';
import { todayMyt } from '../lib/my-time';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { einvoiceOutboxGet, einvoiceOutboxList, einvoiceRefresh, einvoiceSettingsGet, einvoiceSettingsPut } from '../../acc/einvoice-routes';
import { advanceTaken } from '../../acc/reno-ledger';
import { renoProjectsHandler } from '../../acc/reno-projects';
import { listUnitsHandler } from '../../conts/units-route';
import { rentalUnitCostsHandler } from '../../acc/rental-unit-costs';
import { noUnitCostsHandler, subDepartmentSpendHandler } from '../../acc/sub-department-spend';
import { cleaningChargeHandler } from '../../acc/cleaning-charge';
import { cleaningChecksHandler } from '../../acc/cleaning-checks';
import { maintenanceChargeHandler } from '../../acc/maintenance-charge';
import { putRenoCostRatesHandler, putSignedOnHandler, renoPerformanceHandler } from '../../acc/reno-performance';
import { rentalSplitHandler } from '../../conts/pnl-rental-split';
import { rentalLedgerHandler } from '../../conts/pnl-rental-ledger';
import { moneyEntriesHandler, moneyInOutHandler } from '../../conts/money-in-out';
import { setFinanceChargesHandler } from '../../conts/finance-payments';
import { chooseJobHandler, maintenanceSpendHandler } from '../../conts/maintenance-spend';
import {
  changeExpectedCostHandler, expectedCostLogHandler, getAlertSettingsHandler, keepCostAlertHandler, listCostAlertsHandler,
  pendingCostAlertsHandler, putAlertSettingsHandler,
} from '../../acc/reno-cost-review-routes';
import { postJournal, reverseJournal } from '../../acc/engine';
import { beforeLedgerStartMessage, isBeforeLedgerStart, ledgerDatesRefusal, loadLedgerSettings, saveLedgerSettings } from '../../acc/ledger-settings';
import { backfillSoPayments, paymentEntryDisagreements, unbookedPayments } from '../../acc/payments';
import { computeDailyBank } from '../../acc/daily-bank';
import { systemTakings, postCashOverShort } from '../../acc/daily-close';
import { resolveRoles, piLines, DEFAULT_ROLE_CODES, BAD_DEPARTMENT, DEFAULT_DEPARTMENT, departmentQuery, type AccountRole, type Department } from '../../acc/rules';
import { readLineTags, unknownTags, type LineTags } from '../../conts/line-tags';
import { checkProjectsFit, resolveLinesSub } from '../../conts/sub-departments';
import { ledgerSetupStatus, OPEN_BALANCE_ROLES, roleProblem } from '../../conts/ledger-setup-status';
import { splitByItemGroup } from '../../acc/item-group-split';
import { classifyJournal } from '../../acc/journal-class';
import { isReversalPair } from '../../acc/reversal-pairs';
import { resolveJournalRefs } from '../../acc/journal-refs';
import { BAD_TAG, ledgerReport, tagLabels, tagQuery } from './accounting-ledger';
import {
  settlementSetup, settlementSetupSave, settlementUpload, settlementBatches,
  settlementBatchDetail, settlementConfirmRow, settlementConfirmGroup, settlementConfirmMatched, settlementRowUnconfirm,
  settlementIgnoreRow, settlementReleaseRow, settlementWatchlist, settlementExport, settlementInTransit, settlementFindPayments,
  settlementBatchReceived, settlementReceiptUndo,
  settlementMaintenance, settlementMaintenanceMerchant, settlementMaintenanceBank, settlementRematch,
} from './accounting-settlement';
import {
  bankSetup, bankUpload, bankStatements, bankStatementDetail,
  bankRulesList, bankRuleCreate, bankRuleUpdate,
  bankLineReceipt, bankLineMatch, bankLineConfirmReceipt, bankLineIgnore, bankLineUndo, bankLinesMatchGroup, bankStatementPeriod, bankStatementAutoMatch,
  bankStatementRepeats,
} from './accounting-bank';
import { bankMonths, bankMonthDetail, bankMonthClosing } from './accounting-bank-months';
import { bankLocks, bankMonthLock, bankMonthUnlock } from './accounting-bank-locks';
import { paymentCorrections } from './accounting-payment-corrections';
import { billPaidAfterConfirm } from './renovation-auto-bill';
import { bankConfigList, bankConfigSave } from './accounting-bank-config';
import { payoutUpload, payoutList, payoutCharge, payoutChargeUndo, chargeAccountsHandler } from './accounting-payouts';
import {
  chartUnionHandler, chartTickHandler, chartImportHandler, chartImportMatchHandler,
  chartRenameHandler, chartUpdateHandler, chartDeleteHandler, chartCreateHandler,
} from './accounting-chart';
import { itemGroupsList, itemGroupCreate, itemGroupBind, itemGroupPatch, subCategoryBind } from './accounting-item-groups';
import { piPeriodicBackfill } from './accounting-pi-backfill';
import { renoAutocountContract, renoAutocountReceived, renoOpeningApply, renoOpeningPreview } from './accounting-reno-opening';
import { stockCloseStatus, stockCloseRun } from './accounting-stock-close';
import { pnlReport, balanceSheetReport, loadAccounts, loadSums } from './accounting-reports';
import { importOpeningJournal, importOpeningPayables, importOpeningReceivables, openingCheck, reverseOpeningJournal, cutoverDocuments } from '../../acc/opening';
import { importEarlierReceipts } from '../../acc/so-autocount-receipts';
import { importOpeningDeposits, reverseOpeningDeposits } from '../../acc/opening-deposits';
import { createDebtorHandler, listDebtorsHandler, patchDebtorHandler } from '../../conts/debtors-routes';
import { mergeDebtors } from '../../acc/debtor-merge';
import { discardDraftJournal } from '../../acc/draft-journal';
import { AUTOCOUNT_MAX_DOCS, importAutocountJournals, reverseAutocountJournals, type AutocountJournal } from '../../acc/autocount-journals';
import { AUTOCOUNT_PI_MAX, importAutocountPiLines, type AutocountPiIn } from '../../acc/autocount-pi-lines';
import { partyLedgerHandler } from '../../conts/party-ledger';
import { apAgingHandler, arAgingHandler } from '../../conts/aging-routes';
import { createSubDepartmentHandler, listStaffDepartmentsHandler, listSubDepartmentsHandler, updateSubDepartmentHandler } from '../../conts/sub-department-routes';
import { approveLimitRequestHandler, createLimitRequestHandler, getLimitSettingsHandler, listEverydayExpenseHandler, listLimitRequestsHandler, listProjectsHandler, projectLimitHandler, rejectLimitRequestHandler, setEverydayExpenseHandler, setLimitSettingsHandler } from '../../conts/project-limit-routes';
import { projectsOfPurchaseInvoice } from '../../conts/project-limit';
import { spreadOverProjects } from '../lib/po-project';
import * as pettyCash from '../../conts/petty-cash-routes';
import * as formalInvoice from '../../conts/formal-invoice-routes';
import { readFormalInvoiceHandler, replaceQuotationHandler } from '../../conts/formal-invoice-check';
import { listStaffEmailsHandler, putStaffEmailHandler } from '../../conts/staff-emails';
import { financeTodoCountHandler, financeTodoHandler, todoSettingsGetHandler, todoSettingsPutHandler } from '../../conts/finance-todo-routes';
import { billOfEntry, isChangeEntry } from '../../conts/ap-invoice-change';
import * as revisions from '../../conts/request-revision-finance';
import * as paymentRequests from '../../conts/payment-request-routes';
import * as combinedVoucher from '../../conts/combined-voucher';
import { openTrail } from '../../conts/books-history';
import { assertAuditWritable, auditUnavailableBody, compactChanges, fieldChange, recordEntityAudit, type AuditActor } from '../lib/entity-audit';
import { journalEntryEdit } from './accounting-journal-edit';
import { reportLayoutGet, reportLayoutPut, reportLayoutReset } from './accounting-report-layouts';
import { receiptsPaymentsReport } from './accounting-rp';
import { collectionReport } from './accounting-collection';
import { merchantChargesReport } from './accounting-merchant-charges';
import { performanceReport, savePerformanceSettingsHandler } from './accounting-performance';
import { forecastFiguresHandler, forecastGetHandler, forecastPutHandler } from './accounting-forecast';
import { dashboardHandler } from './accounting-dashboard';
import { numberingGet, numberingPut } from './accounting-numbering';
import { receiptsList, receiptEnsure, receiptFormalise, receiptConfirmBanks, receiptDraftEntriesPlan, receiptDraftEntriesRun } from './accounting-receipts';
import { receiptsCheck } from './accounting-receipts-check';
import { receiptsBackfillPlan, receiptsBackfillRun } from './accounting-receipts-backfill';
import { unmatchedBankLinesHandler, unmatchedPaymentsHandler } from './accounting-unmatched-payments';
import { ACCOUNT_SECTIONS, defaultSectionFor } from '../lib/account-sections';
import { dateOrNull } from '../lib/date-coerce';

/* THE GENERAL LEDGER HAD NO PERMISSION CHECK AT ALL — eleven routes, zero
   `hasHouzsPerm` calls, including four that WRITE to the ledger: a hand-written
   journal entry, its posting, and the SI / PI revenue postings.

   Its only gate was `moneyWriteDenial` in the SCM area guard, and that fails
   OPEN for a caller with no position (services/positionPolicy.ts: "Unidentifiable
   caller (no position) -> not denied"). Payment vouchers are double-gated —
   flat keys on every write verb ON TOP of that policy — and the GL, which is
   what a voucher posts INTO, was not gated at all. The asymmetry is even named
   in positionPolicy's own comment: "payment-vouchers additionally checks flat
   scm.payment_voucher.* perms, so it was already double-gated; accounting was
   not gated at all."

   Gated on `scm.payment_voucher.post` — owner decision 2026-08-13, asked
   directly. It reuses a key that already exists and is already granted to the
   finance positions, so nobody is locked out today; inventing a new
   `scm.accounting.post` would have taken effect with NOBODY holding it and
   stopped GL posting until the positions matrix was updated. The semantics are
   near enough: posting a voucher IS posting to the GL. */
const requireGlPost = (c: Parameters<typeof hasHouzsPerm>[0]) =>
  hasHouzsPerm(c, 'scm.payment_voucher.post');
import {
  scopeToCompany, activeCompanyId, companyDocPrefix,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY,
} from '../lib/companyScope';

type AccCtx = Context<{ Bindings: Env; Variables: Variables }>;
export const accounting = new Hono<{ Bindings: Env; Variables: Variables }>();
accounting.use('*', supabaseAuth);
/* Money confirmed on any of these routes: a renovation instalment it pays in full gets its invoice after the answer. */
accounting.use('*', billPaidAfterConfirm);

/* Layer 3 — acquirer settlement reconciliation (brief §3.5). The handlers live
   in accounting-settlement.ts because it is a feature, not an endpoint; they
   are registered HERE, one path each, so every one of them appears in the
   route-capability matrix with its gate. Each handler carries its own
   permission check (the file's `guard`). */
accounting.get('/settlement/setup', settlementSetup);
accounting.patch('/settlement/setup/:code', settlementSetupSave);
// Maintenance takes the company as a parameter (owner: 我会 overall 维护) — the
// handlers re-check it against the caller's own grants.
accounting.get('/settlement/maintenance', settlementMaintenance);
accounting.patch('/settlement/maintenance/merchant', settlementMaintenanceMerchant);
accounting.patch('/settlement/maintenance/bank', settlementMaintenanceBank);
accounting.post('/settlement/batches', settlementUpload);
accounting.get('/settlement/batches', settlementBatches);
accounting.get('/settlement/batches/:id', settlementBatchDetail);
accounting.get('/settlement/batches/:id/export', settlementExport);
accounting.post('/settlement/batches/:id/confirm-matched', settlementConfirmMatched);
accounting.post('/settlement/batches/:id/received', settlementBatchReceived);
accounting.post('/settlement/receipts/:id/undo', settlementReceiptUndo);
accounting.post('/settlement/rows/:id/confirm', settlementConfirmRow);
accounting.post('/settlement/rows/:id/unconfirm', settlementRowUnconfirm);
accounting.post('/settlement/rows/:id/ignore', settlementIgnoreRow);
/* From Houzs's bank reconciliation (14 Dec 2026): confirm a group of rows together, release one, match again. */
accounting.post('/settlement/rows/confirm-together', settlementConfirmGroup);
accounting.post('/settlement/rows/:id/release', settlementReleaseRow);
accounting.post('/settlement/rematch', settlementRematch);
/* "Find the sale" — the card payments the window could not offer (docs/bugs/0792). */
accounting.get('/settlement/rows/:id/find', settlementFindPayments);
accounting.get('/settlement/watchlist', settlementWatchlist);
accounting.get('/settlement/in-transit', settlementInTransit);
/* The acquirer's own payment advice — Public Bank's IBG, which says which
   reports one bank credit pays (owner: 几份 excel 对一份 pdf). */
accounting.post('/settlement/payouts', payoutUpload);
accounting.get('/settlement/payouts', payoutList);
accounting.get('/settlement/charge-accounts', chargeAccountsHandler);
/* A bank charge deducted from one day of an advice, booked to the account
   Finance picks (docs/bugs/0787); and its undo. */
accounting.post('/settlement/payouts/:id/days/:settledOn/charge', payoutCharge);
accounting.delete('/settlement/payouts/:id/days/:settledOn/charge', payoutChargeUndo);

/* Layer 4 — reconciling the BANK's own statement (brief §3.5). Registered the
   same way and for the same reason: one path each, every one in the matrix.
   Owner, 2026-08-19: 我不是应该upload bank statement…然后你也自动核对吗 —
   整张月结单全部对. */
accounting.get('/bank/setup', bankSetup);
/* The chart maintenance surface (roadmap A) — union + per-company ticks +
   the accountant's import. Handlers in accounting-chart.ts. */
/* The product-group ↔ account registry (GL redesign item 1) — the rules that
   decide WHICH purchase/sales account a document line posts to. Handlers in
   accounting-item-groups.ts. */
accounting.get('/item-groups', itemGroupsList);
/* One-shot ledger repair (GL redesign item 3): every posted PI reaches the
   periodic shape — missing journals posted, Dr-330 journals reversed and
   re-posted — through the SAME functions live documents use. dryRun first. */
accounting.post('/backfill/pi-periodic', piPeriodicBackfill);
/* Month-end stock close (GL redesign item 4): the run log + live value, and
   the manual run — the nightly close itself fires from the cron. */
accounting.get('/stock-close', stockCloseStatus);
accounting.post('/stock-close/run', stockCloseRun);
/* The standard statements (GL redesign item 6) — one source (v_gl_entries),
   AutoCount arithmetic; handlers in accounting-reports.ts. */
accounting.get('/reports/pnl', pnlReport);
accounting.get('/reports/receipts-payments', receiptsPaymentsReport);
/* Deposit and balance collected per salesman (owner 2026-09-12; docs/bugs/0825). */
accounting.get('/reports/collection', collectionReport);
/* What each acquirer charged against the gross, per month and per merchant (owner 2026-09-12; docs/bugs/0826). */
accounting.get('/reports/merchant-charges', merchantChargesReport);
accounting.get('/reports/balance-sheet', balanceSheetReport);
/* The layout a statement is drawn on — one tree of categories per report,
   shared by every company, ticked per company (owner 2026-09-14; docs/bugs/0911).
   Handlers in accounting-report-layouts.ts. */
accounting.get('/reports/layout', reportLayoutGet);
accounting.put('/reports/layout', reportLayoutPut);
accounting.delete('/reports/layout', reportLayoutReset);
/* The Performance P&L — the month's orders per group, a budgeted operating
   expense in place of one ledger account, the rest as booked (owner
   2026-09-12; docs/bugs/0835). Handlers in accounting-performance.ts. */
accounting.get('/reports/performance', performanceReport);
/* The Forecast P&L (owner 2026-09-21): a planning grid beside the statements; nothing posts. */
accounting.get('/forecast', forecastGetHandler);
accounting.put('/forecast', forecastPutHandler);
accounting.get('/forecast/figures', forecastFiguresHandler);
/* The Financial Dashboard (owner 2026-09-21): the statements per period, beside the forecast. */
accounting.get('/dashboard', dashboardHandler);
accounting.post('/reports/performance/settings', savePerformanceSettingsHandler);
/* Voucher numbering — the owner's own levers (GL redesign item 8a): per-bank
   letters + suffix width. Handlers in accounting-numbering.ts. */
accounting.get('/numbering', numberingGet);
accounting.put('/numbering', numberingPut);
/* Official Receipts (GL redesign item 9): list / fetch-or-heal / the manual
   money-confirmed button. Handlers in accounting-receipts.ts. */
accounting.get('/receipts', receiptsList);
accounting.post('/receipts/ensure', receiptEnsure);
accounting.get('/receipts/backfill', receiptsBackfillPlan);
accounting.get('/receipts/check', receiptsCheck);
accounting.get('/receipts/banks', receiptConfirmBanks);
accounting.post('/receipts/backfill', receiptsBackfillRun);
accounting.get('/receipts/draft-entries', receiptDraftEntriesPlan);
accounting.post('/receipts/draft-entries', receiptDraftEntriesRun);
accounting.post('/receipts/:id/formalise', receiptFormalise);
/* Unmatched payments (ported from Houzs): customer payments not confirmed or not on the bank yet, and the bank lines
   nothing is matched to. Handlers in accounting-unmatched-payments.ts. */
accounting.get('/unmatched-payments', unmatchedPaymentsHandler);
accounting.get('/unmatched-bank-lines', unmatchedBankLinesHandler);
accounting.post('/item-groups', itemGroupCreate);
accounting.put('/item-groups/:code/accounts', itemGroupBind);
accounting.patch('/item-groups/:code', itemGroupPatch);
accounting.put('/item-groups/sub-categories/:code', subCategoryBind);
accounting.get('/chart', chartUnionHandler);
accounting.put('/chart/tick', chartTickHandler);
accounting.post('/chart/import', chartImportHandler);
accounting.post('/chart/import/match', chartImportMatchHandler);
/* Conts: Debtors, the customers under their controls (conts/debtors-routes.ts). */
accounting.get('/debtors', listDebtorsHandler);
/* Conts: one customer's or supplier's ledger (conts/party-ledger.ts). */
accounting.get('/party-ledger', partyLedgerHandler);
/* Conts: a project's limit and extra limit (conts/project-limit-routes.ts; SOP 3.4). */
accounting.get('/projects', listProjectsHandler);
accounting.get('/units', listUnitsHandler);
/* Rental costs by unit (chew 2 Nov 2026; finance only) — acc/rental-unit-costs.ts. */
accounting.get('/rental-unit-costs', rentalUnitCostsHandler);
/* Spending by sub-department, and a team's costs with no unit (SOP 1.1) — acc/sub-department-spend.ts. */
accounting.get('/reports/sub-departments', subDepartmentSpendHandler);
accounting.get('/no-unit-costs', noUnitCostsHandler);
/* Cleaning's income from Rental: each clean at its internal cost, from the records, never booked (chew 22 Dec 2026) —
   acc/cleaning-charge.ts. */
accounting.get('/reports/cleaning-charge', cleaningChargeHandler);
/* What finance checks beside it: cleans with no price or not charged yet, and cleaning costs saved under Rental (general)
   (from the Cleaning P&L page, chew 22 Dec 2026) — acc/cleaning-checks.ts. */
accounting.get('/reports/cleaning-checks', cleaningChecksHandler);
/* Maintenance's income: the technicians' jobs at the Job list's department charge, and contractors' repairs charged to
   owners, from the records, never booked (chew 22 Dec 2026) — acc/maintenance-charge.ts. */
accounting.get('/reports/maintenance-charge', maintenanceChargeHandler);
/* Renovation's performance: the orders signed in a period and what they are expected to cost, never booked (owner 29 Dec
   2026); the percentages it goes by and an order's signed day need the post key — acc/reno-performance.ts. */
accounting.get('/reports/reno-performance', renoPerformanceHandler);
accounting.put('/reports/reno-performance/rates', putRenoCostRatesHandler);
accounting.put('/reports/reno-performance/contracts/:docNo/signed-on', putSignedOnHandler);
/* Profit and loss · Rental by contract type: a month from the Unit report, through Property OS (finance, 18 Dec 2026;
   chew 22 Dec 2026) — conts/pnl-rental-split.ts. */
accounting.get('/reports/rental-split', rentalSplitHandler);
/* ...and the ledger's own lines in the same columns, by the unit on each line (chew 22 Dec 2026) — conts/pnl-rental-ledger.ts. */
accounting.get('/reports/rental-ledger', rentalLedgerHandler);
/* Receipts and payments by department, and what a figure is made of (owner 28 Dec 2026) — conts/money-in-out.ts. */
accounting.get('/reports/money-in-out', moneyInOutHandler);
accounting.get('/reports/money-in-out/entries', moneyEntriesHandler);
/* Maintenance spend: the month's receipt lines for maintenance jobs or on Maintenance (chew 4 Dec 2026) — conts/maintenance-spend.ts. */
accounting.get('/reports/maintenance-spend', maintenanceSpendHandler);
/* ...and a no-job line put on one of its unit's jobs there ("就放在到时让他们选job", chew 4 Dec 2026). */
accounting.post('/reports/maintenance-spend/lines/:lineId/job', chooseJobHandler);
/* ...and Charge owner on what finance paid itself on 650-0120 ("每笔让财务自己选", chew 4 Dec 2026) — conts/finance-payments.ts. */
accounting.put('/reports/maintenance-spend/finance-lines/:lineId/charges', setFinanceChargesHandler);
accounting.get('/everyday-expense', listEverydayExpenseHandler);
accounting.put('/everyday-expense', setEverydayExpenseHandler);
accounting.get('/project-limit-settings', getLimitSettingsHandler);
accounting.put('/project-limit-settings', setLimitSettingsHandler);
/* Sub-departments (SOP 1.1; chew 4 Nov 2026) — conts/sub-department-routes.ts. */
accounting.get('/sub-departments', listSubDepartmentsHandler);
accounting.post('/sub-departments', createSubDepartmentHandler);
accounting.put('/sub-departments/:id', updateSubDepartmentHandler);
accounting.get('/staff-departments', listStaffDepartmentsHandler);
accounting.get('/projects/:id/limit', projectLimitHandler);
accounting.post('/projects/:id/limit-requests', createLimitRequestHandler);
accounting.get('/limit-requests', listLimitRequestsHandler);
accounting.post('/limit-requests/:id/approve', approveLimitRequestHandler);
accounting.post('/limit-requests/:id/reject', rejectLimitRequestHandler);
/* Conts: Finance's To do (conts/finance-todo-routes.ts) — what waits on finance, and its rule switches. */
accounting.get('/todo', financeTodoHandler);
accounting.get('/todo/count', financeTodoCountHandler);
accounting.get('/todo/settings', todoSettingsGetHandler);
accounting.put('/todo/settings', todoSettingsPutHandler);
/* Conts: petty cash floats and staff receipts (conts/petty-cash-routes.ts; SOP 6). */
accounting.get('/petty-cash/options', pettyCash.optionsHandler);
accounting.get('/petty-cash/floats', pettyCash.listFloatsHandler);
accounting.post('/petty-cash/floats', pettyCash.createFloatHandler);
accounting.patch('/petty-cash/floats/:id', pettyCash.updateFloatHandler);
accounting.get('/petty-cash/floats/:id/receipts', pettyCash.floatReceiptsHandler);
accounting.post('/petty-cash/floats/:id/top-up', pettyCash.topUpHandler);
accounting.post('/petty-cash/floats/:id/returned', pettyCash.returnedHandler);
accounting.get('/petty-cash/receipts', pettyCash.financeReceiptsHandler);
accounting.post('/petty-cash/receipts/check', pettyCash.checkReceiptsHandler);
accounting.post('/petty-cash/receipts/:id/accounts', pettyCash.changeReceiptAccountsHandler);
accounting.post('/petty-cash/receipts/:id/undo-check', pettyCash.undoCheckHandler);
accounting.put('/petty-cash/receipts/:id/split-draft', pettyCash.saveSplitDraftHandler);
accounting.post('/petty-cash/receipts/:id/reject', pettyCash.rejectReceiptHandler);
accounting.post('/petty-cash/receipts/:id/repaid', pettyCash.repaidReceiptHandler);
accounting.put('/petty-cash/receipts/:id/purchase-order', pettyCash.linkReceiptPoHandler);
accounting.post('/petty-cash/receipts/:id/write-off', pettyCash.writeOffReceiptHandler);
accounting.post('/petty-cash/receipts/:id/voucher', pettyCash.receiptVoucherHandler);
accounting.put('/petty-cash/receipts/:id/recoveries', pettyCash.setReceiptRecoveryHandler);
/* A formal invoice owed on a claim or petty cash receipt, or on a request (conts/formal-invoice-routes.ts; chew, 18 Dec 2026). */
accounting.get('/formal-invoices', formalInvoice.financeFormalInvoicesHandler);
accounting.post('/petty-cash/receipts/:id/formal-invoice', formalInvoice.receiptFormalInvoiceHandler);
accounting.post('/payment-requests/:id/formal-invoice', formalInvoice.requestFormalInvoiceHandler);
/* The Check button: what the invoice sent says, and the quotation replaced with it (conts/formal-invoice-check.ts). */
accounting.post('/payment-requests/:id/formal-invoice/read', readFormalInvoiceHandler);
accounting.post('/payment-requests/:id/formal-invoice/replace', replaceQuotationHandler);
/* A supplier's revised quotation or invoice on a request already booked (conts/request-revision-finance.ts). */
accounting.get('/request-revisions', revisions.listRevisionsHandler);
accounting.get('/request-revisions/:id', revisions.revisionDetailHandler);
accounting.get('/request-revisions/:id/files/:fileId', revisions.revisionFileHandler);
accounting.post('/request-revisions/:id/read', revisions.readRevisionHandler);
accounting.post('/request-revisions/:id/accept', revisions.acceptRevisionHandler);
accounting.post('/request-revisions/:id/reject', revisions.rejectRevisionHandler);
accounting.get('/petty-cash/overrides', pettyCash.listOverridesHandler);
accounting.put('/petty-cash/overrides', pettyCash.putOverridesHandler);
accounting.get('/staff-banks', pettyCash.listStaffBanksHandler);
accounting.get('/staff-bank/:userId', pettyCash.getStaffBankHandler);
accounting.put('/staff-bank/:userId', pettyCash.putStaffBankHandler);
accounting.get('/staff-emails', listStaffEmailsHandler);
accounting.put('/staff-email/:userId', putStaffEmailHandler);
accounting.get('/petty-cash/receipts/:id/files/:fileId', pettyCash.financeReceiptFileHandler);
/* Conts: payment requests from staff (conts/payment-request-routes.ts; SOP 3.2, 3.5). */
accounting.get('/payment-requests', paymentRequests.listRequestsHandler);
accounting.post('/payment-requests/:id/voucher', paymentRequests.requestVoucherHandler);
accounting.post('/payment-requests/:id/reject', paymentRequests.rejectRequestHandler);
accounting.put('/payment-requests/:id/recoveries', paymentRequests.setRecoveryHandler);
accounting.post('/payment-requests/:id/close', paymentRequests.closeRequestHandler);
accounting.patch('/payment-requests/:id/supplier', paymentRequests.linkSupplierHandler);
accounting.get('/payment-requests/:id/files/:fileId', paymentRequests.requestFileHandler);
accounting.post('/payment-requests/:id/ap-invoice', paymentRequests.makeRequestApInvoiceHandler);
/* Conts: one voucher for several ticked requests and staff claims (conts/combined-voucher.ts; chew 16 Nov 2026). */
accounting.post('/vouchers/from-claims', combinedVoucher.combinedVoucherHandler);
accounting.post('/debtors', createDebtorHandler);
accounting.patch('/debtors/:id', patchDebtorHandler);

/* One customer under two codes, merged into the one kept (acc/debtor-merge.ts; chew, 17 Nov 2026). */
export const debtorMergeHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown> | null;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const r = await mergeDebtors(c.get('supabase'), co.companyId, String(body?.from ?? ''), String(body?.to ?? ''),
    String(body?.date ?? todayMyt()), body?.dryRun !== false);
  if (!r.ok) return c.json({ error: r.error }, r.status as 400);
  return c.json(r.merge);
};
accounting.post('/debtors/merge', debtorMergeHandler);
accounting.put('/chart/rename', chartRenameHandler);
accounting.put('/chart/update', chartUpdateHandler);
accounting.post('/chart/account', chartCreateHandler);
accounting.delete('/chart/account', chartDeleteHandler);
accounting.get('/bank/config', bankConfigList);
accounting.post('/bank/config', bankConfigSave);
accounting.get('/bank/rules', bankRulesList);
accounting.post('/bank/rules', bankRuleCreate);
accounting.patch('/bank/rules/:id', bankRuleUpdate);
accounting.post('/bank/statements', bankUpload);
accounting.get('/bank/statements', bankStatements);
accounting.get('/bank/statements/:id', bankStatementDetail);
/* An old file re-filed as its month's statement (docs/bugs/0806). */
accounting.post('/bank/statements/:id/period', bankStatementPeriod);
/* The obvious matches, run over a statement uploaded before the rule (docs/bugs/0814). */
accounting.post('/bank/statements/:id/auto-match', bankStatementAutoMatch);
accounting.post('/bank/statements/:id/repeats', bankStatementRepeats);
/* The same reconciliation asked of a MONTH rather than a file — registered
   BEFORE nothing and after the file doors deliberately: `/bank/months` cannot
   collide with `/bank/statements/:id`, and keeping the two families apart is
   what lets a month be assembled out of however many files fed it. */
accounting.get('/bank/months', bankMonths);
accounting.get('/bank/months/:accountCode/:month', bankMonthDetail);
/* Closing a reconciled month, and reopening one (owner: 还有lock 起来不可以随便
   碰). The unlock asks a SECOND permission key inside its handler — reopening
   undoes a document somebody filed. */
accounting.get('/bank/locks', bankLocks);
/* The Finance report of payment corrections made on the amend right
   (docs/bugs/0785) — a filtered read of the SO audit log. */
accounting.get('/payment-corrections', paymentCorrections);
accounting.post('/bank/months/:accountCode/:month/lock', bankMonthLock);
accounting.post('/bank/months/:accountCode/:month/unlock', bankMonthUnlock);
/* The month-end figure typed off the bank's own statement, for an account
   whose files print no balance (docs/bugs/0858). */
accounting.post('/bank/months/:accountCode/:month/closing', bankMonthClosing);
accounting.post('/bank/lines/:id/receipt', bankLineReceipt);
accounting.post('/bank/lines/:id/match', bankLineMatch);
accounting.post('/bank/lines/:id/confirm-receipt', bankLineConfirmReceipt);
accounting.post('/bank/lines/:id/ignore', bankLineIgnore);
accounting.post('/bank/lines/:id/undo', bankLineUndo);
/* Several movements are one entry, or one movement is several (docs/bugs/0803). */
accounting.post('/bank/lines/match-group', bankLinesMatchGroup);

/* ════════════════════════════════════════════════════════════════════════
   Helpers
   ════════════════════════════════════════════════════════════════════════ */

type JeLineIn = {
  accountCode: string;
  debitSen?: number;
  creditSen?: number;
  partyType?: string | null;
  partyCode?: string | null;
  partyName?: string | null;
  notes?: string | null;
  /** Conts: Rental, Supply chain or Shared (spec 3.5); the engine refuses one it does not know. */
  department?: Department | null;
  /** Conts (chew 2 Nov 2026): the project or unit the line belongs to, e.g. a deposit kept by the building. */
  projectId?: number | string | null;
  unitId?: string | null;
  /** Conts (SOP 1.1; chew 4 Nov 2026): the line's sub-department; it sets the department. */
  subDepartmentId?: string | null;
};

/* ════════════════════════════════════════════════════════════════════════
   Chart of Accounts
   ════════════════════════════════════════════════════════════════════════ */

accounting.get('/accounts', async (c) => {
  const sb = c.get('supabase');
  // Chart of Accounts is per-company (scm.accounts.company_id NOT NULL, mig 0083)
  // — scope so one company can't see the other's account codes/names.
  let q = sb
    .from('accounts')
    /* acc_money marks the accounts that ARE money (bank / cash / e-wallet —
       the Daily Bank set). The PV "Paid From" picker offers only these; the
       flag rides along so screens don't hardcode code ranges. special_type is
       the AutoCount special column (0347) — pickers hide the SDC/SCC/SBS
       control accounts by it. */
    .select('account_code, account_name, account_type, parent_code, is_active, acc_money, special_type, section');
  q = scopeToCompany(q, c);
  const { data, error } = await q.order('account_code');
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  /* `sections` = the AutoCount section vocabulary in render order, so a
     picker can group its options under the same headers the chart page
     shows (lib/account-sections.ts, the one home). */
  return c.json({ accounts: data ?? [], sections: ACCOUNT_SECTIONS });
});

/* ── Account roles — which account plays which part ─────────────────────────
   resolveRoles is what the posting rules read; this pair is the OWNER'S window
   onto it. GET answers "which bank is my default, which account is AP" per
   company; PUT repoints ONE role. Only BANK_DEFAULT is repointable from here
   for now (the owner: 默认银行我可以自己maintenance) — the control roles (AR /
   AP) stay code-seeded until there is a reason to move them. */
export const accountRolesGet = async (c: any): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const roles = await resolveRoles(sb, co.companyId);
  const { data: overrides, error } = await sb.from('acc_account_roles')
    .select('role, account_code').eq('company_id', co.companyId);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const overridden = Object.fromEntries(((overrides ?? []) as Array<{ role: string; account_code: string }>).map((r) => [r.role, r.account_code]));
  return c.json({ roles, overridden });
};
accounting.get('/roles', accountRolesGet);

/* Any posting rule (Conts, finance phase 1, spec 3.4): the default bank was the only one before; the rule's account
   must be in the chart, active, not a header, and money where the rule moves money (conts/ledger-setup-status.ts). */
export const accountRolePut = (c: any): Promise<Response> => putRole(c, String(c.req.param('role') ?? '') as AccountRole);
/** The default bank's own door (accountRoles.test.ts mounts it on its fixed path). */
export const accountRolesPutBankDefault = (c: any): Promise<Response> => putRole(c, 'BANK_DEFAULT');

async function putRole(c: any, role: AccountRole): Promise<Response> {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to manage account roles." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  if (!Object.hasOwn(DEFAULT_ROLE_CODES, role)) return c.json({ error: 'unknown_role', message: `${role} is not a posting rule.` }, 400);
  const sb = c.get('supabase');
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const code = String(body.accountCode ?? '').trim();
  if (!code) return c.json({ error: 'account_required' }, 400);

  /* The rule's account, and one child if it has any (a child makes it a header, which posting refuses). */
  const COLS = 'account_code, account_name, acc_money, is_active, parent_code';
  const [own, child] = await Promise.all([
    scopeToCompanyId(sb.from('accounts').select(COLS).eq('account_code', code), co.companyId),
    scopeToCompanyId(sb.from('accounts').select(COLS).eq('parent_code', code), co.companyId).limit(1),
  ]);
  if (own.error || child.error) return c.json({ error: 'load_failed', reason: (own.error ?? child.error)!.message }, 500);
  const rows = [...(own.data ?? []), ...(child.data ?? [])] as Array<{ account_code: string; account_name: string; acc_money: boolean | null; is_active: boolean | null; parent_code: string | null }>;
  const name = rows.find((a) => a.account_code === code)?.account_name ?? '';
  const problem = roleProblem(role, code, rows);
  if (problem === 'missing_account') return c.json({ error: 'no_such_account', message: `${code} is not in this company's chart.` }, 404);
  if (problem === 'inactive') return c.json({ error: 'account_inactive', message: `${code} ${name} is inactive.` }, 409);
  if (problem === 'header') return c.json({ error: 'account_is_header', message: `${code} ${name} has accounts under it — choose one of those.` }, 409);
  if (problem === 'not_money') {
    return c.json({ error: 'not_a_money_account', message: `${code} ${name} is not a bank / cash account. This rule moves money, so it must be one of the money accounts Daily Bank shows.` }, 409);
  }
  if (problem === 'not_clearing') {
    return c.json({ error: 'not_a_clearing_account', message: `${code} ${name} is not a clearing account. Card and online payments wait on a 326- / 327- clearing account (not a bank) until the payout lands.` }, 409);
  }

  /* Moving a rule whose account already carries postings splits the books: what is posted stays on the old account,
     what comes next lands on the new one. Said once, with the balance, before it happens (Conts, spec 3.4). */
  const roleCodes = await resolveRoles(sb, co.companyId);
  const current = roleCodes[role];
  if (current !== code && body.confirm !== true && OPEN_BALANCE_ROLES.includes(role)) {
    const { data: lines, error: lErr } = await paginateAll((from, to) => sb.from('v_gl_entries')
      .select('debit_sen, credit_sen, reversed, reversed_by_je').eq('company_id', co.companyId).eq('account_code', current)
      .order('line_id').range(from, to));
    if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);
    const counted = ((lines ?? []) as Array<{ debit_sen: number; credit_sen: number; reversed?: boolean | null; reversed_by_je?: string | null }>)
      .filter((l) => !isReversalPair(l));
    if (counted.length > 0) {
      const balanceSen = counted.reduce((sum, l) => sum + Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0), 0);
      return c.json({
        error: 'role_in_use', accountCode: current, balanceSen, postings: counted.length,
        message: `${current} already carries ${counted.length} posted line${counted.length === 1 ? '' : 's'}. What is posted stays on ${current}; only what posts next goes to ${code}. Move the balance with a journal entry first.`,
      }, 409);
    }
  }

  const { error: upErr } = await sb.from('acc_account_roles')
    .upsert({ company_id: co.companyId, role, account_code: code }, { onConflict: 'company_id,role' });
  if (upErr) return c.json({ error: 'save_failed', reason: upErr.message }, 500);
  return c.json({ ok: true, role, accountCode: code });
}
accounting.put('/roles/:role', accountRolePut);

/* GET /accounting/setup-status — is the ledger ready to go live? (Conts, spec 3.4) */
export const setupStatusHandler = async (c: any): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  try {
    return c.json(await ledgerSetupStatus(c.get('supabase'), co.companyId));
  } catch (e) {
    return c.json({ error: 'load_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
  }
};
accounting.get('/setup-status', setupStatusHandler);

/* ── Ledger settings — the day the books start, the fiscal year end (Conts) ── */
export const ledgerSettingsGet = async (c: AccCtx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await loadLedgerSettings(c.get('supabase'), co.companyId);
  if (!r.ok) return c.json({ error: 'load_failed' }, 500);
  return c.json(r.settings);
};
accounting.get('/settings/ledger', ledgerSettingsGet);

export const ledgerSettingsPut = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to change the ledger settings." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const patch: { ledgerStartDate?: string | null; fiscalYearEndMonth?: number } = {};
  if (body?.ledgerStartDate !== undefined) {
    const d = body.ledgerStartDate;
    // A real calendar day: 2026-02-30 passes a shape check and Date.parse, and the database then refuses it.
    if (d !== null && !(typeof d === 'string' && isIsoDay(d))) {
      return c.json({ error: 'Enter a date like 2026-12-01.' }, 400);
    }
    patch.ledgerStartDate = d;
  }
  if (body?.fiscalYearEndMonth !== undefined) {
    const m = body.fiscalYearEndMonth;
    if (!Number.isInteger(m) || m < 1 || m > 12) return c.json({ error: 'Choose a month from 1 to 12.' }, 400);
    patch.fiscalYearEndMonth = m;
  }
  const who = String((c.get('houzsUser') as { name?: string } | undefined)?.name ?? (c.get('user') as { id?: string } | undefined)?.id ?? '');
  const sb = c.get('supabase');
  /* The history of who changed what (entity_audit_log): asked first, so a history that cannot be written means
     nothing is saved — the start date decides what posts, and a silent move of it is the one thing not to allow. */
  const before = await loadLedgerSettings(sb, co.companyId);
  if (!before.ok) return c.json({ error: 'load_failed' }, 500);
  const audit = { entityType: 'LEDGER_SETTINGS' as const, entityId: String(co.companyId), action: 'UPDATE' as const, companyId: co.companyId };
  if (!(await assertAuditWritable(sb, audit)).ok) return c.json(auditUnavailableBody(), 409);
  const saved = await saveLedgerSettings(sb, co.companyId, patch, who);
  if (!saved.ok) return c.json({ error: 'save_failed', reason: saved.error }, 500);
  const r = await loadLedgerSettings(sb, co.companyId);
  if (!r.ok) return c.json({ error: 'load_failed' }, 500);
  const changes = compactChanges([
    fieldChange('ledger_start_date', before.settings.ledgerStartDate, r.settings.ledgerStartDate),
    fieldChange('fiscal_year_end_month', before.settings.fiscalYearEndMonth, r.settings.fiscalYearEndMonth),
  ]);
  if (changes.length > 0) {
    await recordEntityAudit(sb, { ...audit, actor: c.get('houzsUser') as AuditActor | undefined, fieldChanges: changes });
  }
  return c.json(r.settings);
};
accounting.put('/settings/ledger', ledgerSettingsPut);

/* ── E-invoice settings and outbox (renovation; nothing is sent) — acc/einvoice-routes.ts ── */
accounting.get('/einvoice/settings', einvoiceSettingsGet);
accounting.put('/einvoice/settings', einvoiceSettingsPut);
accounting.get('/einvoice/outbox', einvoiceOutboxList);
accounting.post('/einvoice/outbox/refresh', einvoiceRefresh);
accounting.get('/einvoice/outbox/:id', einvoiceOutboxGet);

/* ── Renovation project status (SOP 4.2.3; management only) — acc/reno-projects.ts ── */
accounting.get('/reno-projects', renoProjectsHandler);
/* The expected-cost review (SOP 4.2.1) — acc/reno-cost-review-routes.ts. Changing or keeping needs scm.reno_estimate.change. */
accounting.get('/reno-cost-alerts', listCostAlertsHandler);
accounting.get('/reno-cost-alerts/pending-count', pendingCostAlertsHandler);
accounting.post('/reno-cost-alerts/:id/keep', keepCostAlertHandler);
accounting.post('/reno-projects/:soDocNo/expected-cost', changeExpectedCostHandler);
accounting.get('/reno-expected-cost-log', expectedCostLogHandler);
accounting.get('/reno-alert-settings', getAlertSettingsHandler);
accounting.put('/reno-alert-settings', putAlertSettingsHandler);

/* ── Opening balances (Conts, spec 3.8) — acc/opening.ts. Writing them needs the post key; the check is read by
   the same people (it shows control and bank balances). ── */
const OPENING_MAX_ROWS = 5000;
async function openingBody(c: AccCtx, key: 'lines' | 'rows'): Promise<{ ok: true; companyId: number; items: never[] } | { ok: false; res: Response }> {
  if (!requireGlPost(c)) return { ok: false, res: c.json({ error: "You don't have permission to post to the general ledger." }, 403) };
  const co = requireActiveCompanyId(c);
  if (!co.ok) return { ok: false, res: c.json(co.refusal, 409) };
  let body: Record<string, unknown> | null;
  try { body = await c.req.json(); } catch { return { ok: false, res: c.json({ error: 'invalid_json' }, 400) }; }
  /* Only the list is checked here; acc/opening.ts checks each row. */
  const items = body?.[key] as never[] | undefined;
  if (!Array.isArray(items) || items.length === 0) return { ok: false, res: c.json({ error: 'The file has no rows.' }, 400) };
  if (items.length > OPENING_MAX_ROWS) return { ok: false, res: c.json({ error: `At most ${OPENING_MAX_ROWS} rows at a time.` }, 400) };
  return { ok: true, companyId: co.companyId, items };
}
const actorName = (c: AccCtx): string =>
  String((c.get('houzsUser') as { name?: string } | undefined)?.name ?? (c.get('user') as { id?: string } | undefined)?.id ?? '');
const actorId = (c: AccCtx): string => String((c.get('user') as { id?: string } | undefined)?.id ?? '');

export const openingJournalHandler = async (c: AccCtx): Promise<Response> => {
  const b = await openingBody(c, 'lines');
  if (!b.ok) return b.res;
  const r = await importOpeningJournal(c.get('supabase'), b.companyId, b.items, actorName(c));
  return r.ok ? c.json(r) : c.json({ error: r.error }, 409);
};
accounting.post('/opening/journal', openingJournalHandler);

export const openingJournalReverseHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await reverseOpeningJournal(c.get('supabase'), co.companyId);
  return r.ok ? c.json(r) : c.json({ error: r.error }, 409);
};
accounting.post('/opening/journal/reverse', openingJournalReverseHandler);

export const openingReceivablesHandler = async (c: AccCtx): Promise<Response> => {
  const b = await openingBody(c, 'rows');
  if (!b.ok) return b.res;
  return c.json(await importOpeningReceivables(c.get('supabase'), b.companyId, b.items, actorId(c)));
};
accounting.post('/opening/receivables', openingReceivablesHandler);

export const openingPayablesHandler = async (c: AccCtx): Promise<Response> => {
  const b = await openingBody(c, 'rows');
  if (!b.ok) return b.res;
  return c.json(await importOpeningPayables(c.get('supabase'), b.companyId, b.items, actorId(c)));
};
accounting.post('/opening/payables', openingPayablesHandler);

/* The AutoCount receipts behind what customers had paid on their orders before go-live (acc/so-autocount-receipts.ts; owner,
   29 Dec 2026). They post nothing. */
export const openingReceiptsHandler = async (c: AccCtx): Promise<Response> => {
  const b = await openingBody(c, 'rows');
  if (!b.ok) return b.res;
  return c.json(await importEarlierReceipts(c.get('supabase'), b.companyId, b.items, actorName(c) || null));
};
accounting.post('/opening/receipts', openingReceiptsHandler);

/* The books kept in AutoCount after the ledger start, as journals (acc/autocount-journals.ts; chew, 17 Nov 2026). */
export const autocountJournalsHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown> | null;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const docs = body?.docs;
  if (!Array.isArray(docs) || docs.length === 0) return c.json({ error: 'Send the documents.' }, 400);
  if (docs.length > AUTOCOUNT_MAX_DOCS) return c.json({ error: `At most ${AUTOCOUNT_MAX_DOCS} documents at a time.` }, 400);
  return c.json(await importAutocountJournals(c.get('supabase'), co.companyId, docs as AutocountJournal[]));
};
accounting.post('/opening/autocount-journals', autocountJournalsHandler);

/* An AutoCount document that turns out to be paper the ERP had booked already: its journal is taken back, on its own day. */
export const autocountReverseHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown> | null;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const docNos = body?.docNos;
  const why = typeof body?.why === 'string' && body.why.trim() ? body.why.trim() : 'booked in the ERP already';
  if (!Array.isArray(docNos) || docNos.length === 0) return c.json({ error: 'Send the document numbers.' }, 400);
  if (docNos.length > AUTOCOUNT_MAX_DOCS) return c.json({ error: `At most ${AUTOCOUNT_MAX_DOCS} documents at a time.` }, 400);
  return c.json(await reverseAutocountJournals(c.get('supabase'), co.companyId, docNos.map(String), why));
};
accounting.post('/opening/autocount-journals/reverse', autocountReverseHandler);

/* What AutoCount's purchase invoices said, line by line, view only, and the opening bills they are behind
   (acc/autocount-pi-lines.ts; chew, 24 Nov 2026). { pis, dryRun }: a dry run stores nothing and says what it would link. */
export const autocountPiLinesHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown> | null;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const pis = body?.pis;
  if (!Array.isArray(pis) || pis.length === 0) return c.json({ error: 'Send the purchase invoices.' }, 400);
  if (pis.length > AUTOCOUNT_PI_MAX) return c.json({ error: `At most ${AUTOCOUNT_PI_MAX} purchase invoices at a time.` }, 400);
  const r = await importAutocountPiLines(c.get('supabase'), co.companyId, pis as AutocountPiIn[], body?.dryRun === true);
  return 'ok' in r ? c.json({ error: r.error }, 409) : c.json(r);
};
accounting.post('/opening/autocount-pi-lines', autocountPiLinesHandler);

/* The open documents brought to AutoCount's as at the day it stopped (acc/opening.ts cutoverDocuments; chew, 17 Nov
   2026). { asOf, receivables, payables, dryRun }: a dry run says what it would remove, keep and add. */
export const cutoverHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown> | null;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const ar = Array.isArray(body?.receivables) ? body!.receivables as never[] : [];
  const ap = Array.isArray(body?.payables) ? body!.payables as never[] : [];
  if (ar.length + ap.length > OPENING_MAX_ROWS) return c.json({ error: `At most ${OPENING_MAX_ROWS} rows at a time.` }, 400);
  const r = await cutoverDocuments(c.get('supabase'), co.companyId, String(body?.asOf ?? ''), ar, ap, actorId(c), body?.dryRun !== false);
  return 'ok' in r && r.ok === false ? c.json({ error: r.error }, 409) : c.json(r);
};
accounting.post('/opening/cutover', cutoverHandler);

export const openingCheckHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to read the opening balances." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await openingCheck(c.get('supabase'), co.companyId);
  return r.ok ? c.json(r) : c.json({ error: r.error }, 409);
};
accounting.get('/opening/check', openingCheckHandler);
/* Opening deposits by project or unit (chew 2 Nov 2026) — acc/opening-deposits.ts. { rows, dryRun? } previews or posts. */
export const openingDepositsHandler = async (c: AccCtx): Promise<Response> => {
  const b = await openingBody(c, 'rows');
  if (!b.ok) return b.res;
  let dryRun = false;
  try { dryRun = (await c.req.json() as { dryRun?: unknown }).dryRun === true; } catch { /* read once above */ }
  const r = await importOpeningDeposits(c.get('supabase'), b.companyId, b.items, actorName(c), { dryRun });
  return r.ok ? c.json(r) : c.json(r, 409);
};
accounting.post('/opening/deposits', openingDepositsHandler);
export const openingDepositsReverseHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await reverseOpeningDeposits(c.get('supabase'), co.companyId);
  return r.ok ? c.json(r) : c.json({ error: r.error }, 409);
};
accounting.post('/opening/deposits/reverse', openingDepositsReverseHandler);
/* Renovation contracts signed before the ledger start, seeded at go-live (accounting-reno-opening.ts; posts nothing). */
accounting.post('/renovation-opening/preview', renoOpeningPreview);
accounting.post('/renovation-opening/apply', renoOpeningApply);
/* What AutoCount collected on a contract before go-live, from its AR collection list (chew, 25 Nov 2026). */
accounting.post('/renovation-opening/autocount-received', renoAutocountReceived);
/* A contract AutoCount booked, entered again after go-live: handed back to AutoCount's figures (acc/reno-autocount-contract). */
accounting.post('/renovation-opening/autocount-contract', renoAutocountContract);

/* ════════════════════════════════════════════════════════════════════════
   Journal Entries
   ════════════════════════════════════════════════════════════════════════ */

export const journalEntriesList = async (c: any): Promise<Response> => {
  const sb = c.get('supabase');
  const sourceType = c.req.query('sourceType');
  const sourceDocNo = c.req.query('sourceDocNo');
  const from = c.req.query('from');
  const to = c.req.query('to');
  const posted = c.req.query('posted');
  const pageRaw = c.req.query('page');
  const paginate = pageRaw !== undefined && pageRaw !== '';
  const pageIndex = Math.max(0, Math.trunc(Number(pageRaw)) || 0);
  const pageSizeRaw = Number(c.req.query('pageSize'));
  const pageSize = Number.isFinite(pageSizeRaw) && pageSizeRaw > 0 ? Math.min(100, Math.trunc(pageSizeRaw)) : 50;
  const searchTerm = escapeForOr(String(c.req.query('q') ?? ''));
  const tag = tagQuery(c);
  if (!tag) return c.json(BAD_TAG, 400);

  const entries = (counted: boolean) => {
    let q = sb.from('journal_entries')
      .select('id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen, total_credit_sen, posted, posted_at, reversed, created_at', counted ? { count: 'exact' } : undefined);
    if (sourceType)  q = q.eq('source_type', sourceType);
    if (sourceDocNo) q = q.eq('source_doc_no', sourceDocNo);
    if (from)        q = q.gte('entry_date', from);
    if (to)          q = q.lte('entry_date', to);
    if (posted === 'true')  q = q.eq('posted', true);
    if (posted === 'false') q = q.eq('posted', false);
    if (paginate && searchTerm) {
      q = q.or(['je_no', 'source_type', 'source_doc_no', 'narration'].map((column) => `${column}.ilike.%${searchTerm}%`).join(','));
    }
    return scopeToCompany(q, c) // multi-company: isolate JEs to the active company
      .order('entry_date', { ascending: false })
      .order('je_no', { ascending: false });
  };
  const start = paginate ? pageIndex * pageSize : 0;
  const size = paginate ? pageSize : 500;

  /* Conts (finance, 30 Dec 2026): ?unit= / ?project= keep the entries with a line for it, the General ledger's own
     filter. The unit is on the line, so its lines are read first, then their entries, and the page is cut here. */
  const readTagged = async (): Promise<{ data: Array<Record<string, unknown>>; error: { message: string } | null; count: number }> => {
    const tagged = await paginateAll<{ journal_entry_id: string }>((f, t) => {
      let q = scopeToCompany(sb.from('journal_entry_lines').select('id, journal_entry_id'), c);
      if (tag.unitId) q = q.eq('unit_id', tag.unitId);
      if (tag.projectId != null) q = q.eq('project_id', tag.projectId);
      return q.order('id').range(f, t);
    });
    if (tagged.error) return { data: [], error: tagged.error, count: 0 };
    const ids = [...new Set((tagged.data ?? []).map((l) => String(l.journal_entry_id)))];
    const found = await chunkIn<Record<string, unknown>>(ids, (batch, f, t) => entries(false).in('id', batch).range(f, t));
    if (found.error) return { data: [], error: found.error, count: 0 };
    const newestFirst = found.data.sort((a, b) => String(b.entry_date).localeCompare(String(a.entry_date)) || String(b.je_no).localeCompare(String(a.je_no)));
    return { data: newestFirst.slice(start, start + size), error: null, count: newestFirst.length };
  };
  const { data, error, count } = await (tag.unitId || tag.projectId != null ? readTagged()
    : paginate ? entries(true).range(start, start + size - 1) : entries(false).limit(size));
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  /* THE FIVE JOURNALS (GL redesign item 7) — each entry labelled the
     AutoCount way (SALES/PURCHASE/BANK/CASH/GENERAL), derived per request
     from its source type and, for the money-side documents, from which money
     account its lines actually touch (acc/journal-class.ts). One lines read
     for the whole page, never one per entry. */
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const jeIds = rows.map((r) => r.id);
  /* ?withLines=1 — the Journal page grouped per entry (docs/bugs/0935): the
     same one lines read, carrying the whole line, and the entry's references
     (Ref. 1 / Ref. 2 / who — acc/journal-refs, the GL page's own) so the page
     prints an entry the way the ledger prints its lines. */
  const withLines = ['1', 'true'].includes(String(c.req.query('withLines') ?? ''));
  type LineOut = { line_no: number; account_code: string; debit_sen: number; credit_sen: number; party_name: string | null; notes: string | null; unit_id: string | null; project_id: number | null };
  const codesByJe = new Map<unknown, string[]>();
  const linesByJe = new Map<unknown, LineOut[]>();
  if (jeIds.length > 0) {
    /* Batched and paged (chunkIn): 500 entry ids in one `in` list made a ~19KB URL, and 500 entries carry several
       thousand lines while one read stops at 1,000 — entries past it lost their lines and their journal label. */
    const { data: lineRows, error: lnErr } = await chunkIn(jeIds as string[], (batch, from, to) => sb
      .from('journal_entry_lines')
      .select(withLines ? 'id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_name, notes, unit_id, project_id' : 'id, journal_entry_id, account_code')
      .in('journal_entry_id', batch)
      .order('id')
      .range(from, to));
    if (lnErr) return c.json({ error: 'load_failed', reason: lnErr.message }, 500);
    for (const l of (lineRows ?? []) as unknown as Array<{ journal_entry_id: unknown; account_code: string } & Partial<LineOut>>) {
      const list = codesByJe.get(l.journal_entry_id) ?? [];
      list.push(l.account_code);
      codesByJe.set(l.journal_entry_id, list);
      if (withLines) {
        const full = linesByJe.get(l.journal_entry_id) ?? [];
        full.push({ line_no: Number(l.line_no ?? 0), account_code: l.account_code, debit_sen: Number(l.debit_sen ?? 0), credit_sen: Number(l.credit_sen ?? 0), party_name: l.party_name ?? null, notes: l.notes ?? null, unit_id: l.unit_id ?? null, project_id: l.project_id == null ? null : Number(l.project_id) });
        linesByJe.set(l.journal_entry_id, full);
      }
    }
  }
  const companyId = activeCompanyId(c) ?? null;
  const roles = await resolveRoles(sb, companyId);
  const classed = rows.map((r): Record<string, unknown> => ({
    ...r,
    journal_class: classifyJournal(String(r.source_type ?? ''), codesByJe.get(r.id) ?? [], roles.CASH),
  }));
  const journal = String(c.req.query('journal') ?? '').trim().toUpperCase();
  const page = journal ? classed.filter((r) => r.journal_class === journal) : classed;
  const pagedMeta = paginate ? { total: count ?? rows.length, page: pageIndex, pageSize } : {};
  if (!withLines || companyId == null) return c.json({ journalEntries: page, ...pagedMeta });

  const refs = await resolveJournalRefs(sb, companyId, page.map((r) => {
    const ls = (linesByJe.get(r.id) ?? []).sort((a, b) => a.line_no - b.line_no);
    return { jeNo: String(r.je_no), sourceType: r.source_type == null ? null : String(r.source_type), sourceDocNo: r.source_doc_no == null ? null : String(r.source_doc_no), partyName: ls.map((l) => l.party_name).find((p) => p != null && p !== '') ?? null, notes: r.narration == null ? null : String(r.narration) };
  }));
  if (!refs.ok) return c.json({ error: 'load_failed', reason: refs.reason }, 500);
  /* Each line's unit and project by name, as the General ledger shows them. */
  const tags = await tagLabels(sb, companyId, page.flatMap((r) => linesByJe.get(r.id) ?? []));
  if (!tags.ok) return c.json({ error: 'load_failed', reason: tags.reason }, 500);
  const named = (l: LineOut) => ({
    ...l,
    unit: l.unit_id ? tags.value.unit.get(l.unit_id) ?? l.unit_id : null,
    project: l.project_id != null ? tags.value.project.get(String(l.project_id)) ?? `Project ${l.project_id}` : null,
  });
  return c.json({
    journalEntries: page.map((r) => {
      const ref = refs.refs.get(String(r.je_no));
      return { ...r, lines: (linesByJe.get(r.id) ?? []).sort((a, b) => a.line_no - b.line_no).map(named), doc: ref?.doc ?? r.source_doc_no ?? null, doc2: ref?.doc2 ?? null, who: ref?.who ?? null, reference: ref?.reference ?? null };
    }),
    ...pagedMeta,
  });
};
accounting.get('/journal-entries', journalEntriesList);

accounting.get('/journal-entries/:id', async (c) => {
  const id = c.req.param('id');
  const sb = c.get('supabase');
  const { data: je, error: e1 } = await scopeToCompany(
    sb
      .from('journal_entries')
      .select('*')
      .eq('id', id),
    c,
  )
    .single();
  if (e1) return c.json({ error: 'not_found', reason: e1.message }, 404);
  const { data: lines, error: e2 } = await sb
    .from('journal_entry_lines')
    .select('*')
    .eq('journal_entry_id', id)
    .order('line_no');
  if (e2) return c.json({ error: 'load_failed', reason: e2.message }, 500);
  return c.json({ journalEntry: je, lines: lines ?? [] });
});

export const journalEntryCreateHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to write to the general ledger." }, 403);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }

  /* `??` is NULLISH — a cleared <input type="date"> posts "", which sails past
     it into journal_entries.entry_date (`date NOT NULL`) and 500s the post.
     Blank takes the same path an absent key already takes: today. */
  const entryDate = dateOrNull(body.entryDate) ?? todayMyt();
  /* Hand-written journals are ALWAYS 'MANUAL'. The old route trusted
     body.sourceType, which let an operator mint an entry that impersonates a
     document type ('SI', 'PV', …) — colliding with the real document's
     idempotency and dodging the manual-journal control-account block. */
  const sourceType = 'MANUAL';
  const sourceDocNo = body.sourceDocNo ?? null;
  const narration = body.narration ?? null;
  const lines = Array.isArray(body.lines) ? (body.lines as JeLineIn[]) : [];
  if (lines.length < 2) return c.json({ error: 'min_2_lines' }, 400);

  let dr = 0, cr = 0;
  for (const l of lines) {
    dr += Number(l.debitSen ?? 0);
    cr += Number(l.creditSen ?? 0);
  }
  if (dr !== cr) return c.json({ error: 'unbalanced', debit: dr, credit: cr }, 400);
  if (dr === 0) return c.json({ error: 'zero_amount' }, 400);

  const sb = c.get('supabase');
  const jeCompanyId = activeCompanyId(c);

  /* Conts (SOP 1.1): each line's sub-department sets its department, before the unit is checked against it. */
  const subs = await resolveLinesSub(sb, jeCompanyId ?? 0, lines);
  if (!subs.ok) return c.json({ error: subs.error, message: subs.message }, subs.status);
  subs.lines.forEach((s, i) => { if (s) lines[i]!.department = s.department; });

  /* Conts: each line's project or unit, checked as on a voucher line. */
  const tags: LineTags[] = [];
  for (const [i, l] of lines.entries()) {
    const t = readLineTags(l, String(l.department ?? DEFAULT_DEPARTMENT), i + 1);
    if ('error' in t) return c.json(t, 400);
    tags.push(t);
  }
  const badTag = await unknownTags(sb, jeCompanyId ?? 0, tags);
  if (badTag) return c.json(badTag, badTag.error === 'load_failed' ? 500 : 400);
  /* Each named project fits its line's sub-department (SOP 1.1). */
  const fit = await checkProjectsFit(sb, jeCompanyId ?? 0, subs.list, lines.map((l, i) => ({ subDepartmentId: subs.lines[i]?.subDepartmentId ?? null, department: String(l.department ?? DEFAULT_DEPARTMENT), projectId: tags[i]!.projectId })));
  if (fit) return c.json({ error: 'project_mismatch', message: fit }, 400);
  const trail = await openTrail(c, 'JOURNAL_ENTRY', 'CREATE', jeCompanyId ?? null);
  if ('resp' in trail) return trail.resp;

  /* Through the ONE gate (acc/engine), as a DRAFT — posting stays a separate,
     gated step. The engine additionally validates the chart, which this route
     never did: an account code the company does not have (or a parent header,
     or a deactivated account) is now a 400 instead of a line the trial balance
     can see but the chart cannot explain. */
  const r = await postJournal(sb, {
    companyId: jeCompanyId ?? null,
    entryDate,
    sourceType,
    sourceDocNo,
    narration,
    lines: lines.map((l, i) => ({
      accountCode: l.accountCode,
      debitSen: Number(l.debitSen ?? 0),
      creditSen: Number(l.creditSen ?? 0),
      partyType: l.partyType ?? null,
      partyCode: l.partyCode ?? null,
      partyName: l.partyName ?? null,
      notes: l.notes ?? null,
      department: l.department ?? null,
      projectId: tags[i]!.projectId,
      unitId: tags[i]!.unitId,
      subDepartmentId: subs.lines[i]?.subDepartmentId ?? null,
    })),
    postNow: false,
  });
  if (!r.ok) {
    if (r.status === 'before_ledger_start') return c.json({ error: r.reason }, 409);
    if (r.status === 'account_invalid' || r.status === 'bad_line') return c.json({ error: r.status, reason: r.reason }, 400);
    if (r.status === 'lines_insert_failed') return c.json({ error: 'lines_insert_failed', reason: r.reason }, 500);
    return c.json({ error: 'insert_failed', reason: r.reason }, 500);
  }
  await trail.keep('CREATE', { id: r.jeId });
  const { data: je, error: jeReadErr } = await sb.from('journal_entries').select('*').eq('id', r.jeId).maybeSingle();
  // The draft IS created at this point — a failed read-back degrades the
  // response body, never the outcome.
  if (jeReadErr) return c.json({ journalEntry: { id: r.jeId, je_no: r.jeNo }, lineCount: lines.length }, 201);
  return c.json({ journalEntry: je ?? { id: r.jeId, je_no: r.jeNo }, lineCount: lines.length }, 201);
};
accounting.post('/journal-entries', journalEntryCreateHandler);

/* POST /journal-entries/:id/post — mark a journal entry posted.
 *
 * LEAK FIX (audit item 1). This used to post by BLIND ID: no load, no company
 * scope, no status check. `UPDATE journal_entries SET posted = true WHERE id =
 * $1` on a service-role client — RLS is bypassed, so that predicate WAS the
 * isolation boundary and it named only the id. Anyone signed into company A
 * who could produce a company B journal-entry id posted B's GL entry, and the
 * only trace was a posted JE in B's books that nobody in B did.
 *
 * Now: resolve the company (required — see requireActiveCompanyId), LOAD the
 * entry within it, check its status, and scope the UPDATE itself as well. The
 * update carries the company predicate too, rather than trusting the load —
 * they run as two statements, and the one that writes is the one that has to
 * be safe.
 *
 * Exported so the route test can drive it without the supabaseAuth bridge,
 * which cannot run in this harness. */
export const postJournalEntryHandler = async (c: any) => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const id = c.req.param('id');
  const sb = c.get('supabase');

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  // Load within the company first. A miss means "not yours OR not there", and
  // both answer the same way — telling A that B's id exists is itself a leak.
  const { data: je, error: loadErr } = await scopeToCompanyId(
    sb.from('journal_entries').select('id, je_no, posted, reversed, entry_date').eq('id', id),
    co.companyId,
  ).maybeSingle();
  if (loadErr) return c.json({ error: 'load_failed', reason: loadErr.message }, 500);
  if (!je) return c.json(NOT_THIS_COMPANY, 404);

  /* A draft dated before the books start (saved before the start was set)
     would otherwise reach the ledger here, past postJournal's check. */
  const ls = await loadLedgerSettings(sb, co.companyId);
  if (!ls.ok) return c.json({ error: 'load_failed', reason: 'The ledger settings could not be read.' }, 500);
  if (isBeforeLedgerStart(String((je as { entry_date?: string }).entry_date ?? ''), ls.settings)) {
    return c.json({ error: beforeLedgerStartMessage(ls.settings.ledgerStartDate as string) }, 409);
  }

  // Status checks the blind update never made.
  if ((je as { posted?: boolean }).posted === true) {
    return c.json({ error: 'already_posted', message: 'This journal entry is already posted.' }, 409);
  }
  if ((je as { reversed?: boolean }).reversed === true) {
    return c.json({
      error: 'je_reversed',
      message: 'This journal entry was reversed and cannot be posted. Create a new one.',
    }, 409);
  }

  const trail = await openTrail(c, 'JOURNAL_ENTRY', 'POST', co.companyId, id);
  if ('resp' in trail) return trail.resp;
  const { data, error } = await scopeToCompanyId(
    sb.from('journal_entries').update({ posted: true }).eq('id', id),
    co.companyId,
  ).select('*').maybeSingle();
  if (error) {
    // The trigger throws if unbalanced — pass through as 400
    if (String(error.message).includes('not balanced')) {
      return c.json({ error: 'unbalanced', reason: error.message }, 400);
    }
    return c.json({ error: 'post_failed', reason: error.message }, 500);
  }
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  await trail.keep('POST');
  return c.json({ journalEntry: data });
};

accounting.post('/journal-entries/:id/post', postJournalEntryHandler);
/* A manual journal edited in one step — validate, draft, reverse the old on its
   own day, post the new (owner 2026-09-15: 我无法 edit). Lives next door. */
accounting.put('/journal-entries/:id', journalEntryEdit);

/* ════════════════════════════════════════════════════════════════════════
   Auto-post helpers — SI / PI confirm
   ════════════════════════════════════════════════════════════════════════ */

export const postSiHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const invoiceNumber = String(c.req.param('invoiceNumber'));
  const sb = c.get('supabase');

  /* LEAK GUARD (DRAFT, two-state — 2026-06-25 anchoring diff vs 2990) — a DRAFT SI
     has not committed any revenue; the manual re-post endpoint must refuse it, or an
     operator could post a draft's revenue out-of-band (the SI route's confirm
     transition is the ONLY path that should post a draft). postSiRevenue itself does
     not check status, so the guard lives here at the caller.

     Company scope (owner audit 2026-07-22): the SELECT was pinned only by
     invoice_number, safe TODAY because doc-number prefixes ('2990-SI-…') are
     globally unique. Tightening now so a future prefix rule change or a
     collision cannot post revenue against the wrong company's books. */
  {
    const { data: si } = await scopeToCompany(
      sb.from('sales_invoices').select('status').eq('invoice_number', invoiceNumber),
      c,
    ).maybeSingle();
    if (!si) return c.json({ error: 'invoice_not_found' }, 404);
    if ((si as { status?: string }).status === 'DRAFT') {
      return c.json({ error: 'not_postable', message: 'SI is a draft — confirm it (DRAFT → Issued) before posting revenue.' }, 409);
    }
  }

  // Delegates to the shared idempotent poster (post-si-revenue). Same code path
  // the SI POST handler uses on confirm, so manual + auto posting can never
  // diverge or double-post.
  const r = await postSiRevenue(sb, invoiceNumber);

  if (r.ok) {
    /* Nothing to post and nothing wrong: AutoCount already booked this sale.
       Answered explicitly so the caller is not left inferring it from a missing
       jeNo. */
    if (r.status === 'migrated_source') {
      return c.json({ ok: true, status: 'migrated_source', posted: false, message: MIGRATED_NO_GL_MESSAGE });
    }
    if (r.status === 'opening_document') return c.json({ ok: true, status: 'opening_document', posted: false, message: OPENING_NO_GL_MESSAGE });
    if (r.status === 'before_ledger_start') return c.json({ error: beforeLedgerStartMessage(r.ledgerStartDate) }, 409);
    if (r.status === 'already_posted') {
      // Keep the historical 409 contract for the explicit re-post endpoint.
      return c.json({
        error: 'already_posted', existingJe: { id: r.jeId, je_no: r.jeNo },
        message: `${r.jeNo} is its journal already. If the invoice still shows as not in the books, open that entry on Journal entries and press Post.`,
      }, 409);
    }
    return c.json({ ok: true, jeNo: r.jeNo, jeId: r.jeId, totalSen: r.totalSen });
  }
  if (r.status === 'invoice_not_found') return c.json({ error: 'invoice_not_found' }, 404);
  if (r.status === 'zero_total')        return c.json({ error: 'zero_total' }, 400);
  if (r.status === 'customer_no_account') return c.json({ error: 'customer_no_account', message: r.reason }, 409);
  /* The operator can fix these (bind the group, repair the line): a 400 with the sentence, as /post/pi answers. */
  if (r.status === 'group_unbound' || r.status === 'no_lines' || r.status === 'line_ungrouped') {
    return c.json({ error: r.status, message: r.reason }, 400);
  }
  return c.json({ error: r.status, reason: r.reason }, 500);
};
accounting.post('/post/si/:invoiceNumber', postSiHandler);

/* ── postPiAccounting (extracted 2026-06-01) — idempotent PI → GL post ──────
   Writes Dr <each group's purchase account> / Cr AP for the PI total (the
   AutoCount periodic shape, GL redesign item 2 — Dr INVENTORY until
   2026-09-05; stock value now reaches the GL only as the month-end
   adjustment). Shared by
   the manual POST /post/pi route AND resyncPiAccounting (void+repost on a
   post-issue line edit). Mirrors postSiRevenue: keyed on an ACTIVE (non-reversed)
   PI JE, so a reversed original never blocks a fresh re-post. */
export type PostPiResult =
  | { ok: true; status: 'posted'; jeNo: string; jeId: string; totalSen: number }
  | { ok: true; status: 'already_posted'; jeNo: string; jeId: string }
  /* Deliberately not posted, and that is a SUCCESS — see the migrated guard
     below. It is `ok: true` so the confirm handler does not write its
     "AP/GL post FAILED" audit row for a thing that was never meant to post. */
  | { ok: true; status: 'migrated_source' }
  /* An opening balance (Conts, migration 0136): its money is in the OPENING journal already. */
  | { ok: true; status: 'opening_document' }
  /* Dated before the ledger start (Conts): already in the opening balances. */
  | { ok: true; status: 'before_ledger_start'; ledgerStartDate: string }
  | { ok: false; status: 'invoice_not_found' | 'zero_total' | 'je_insert_failed' | 'lines_insert_failed' | 'post_failed'
      /* The periodic-shape refusals (GL redesign item 2): fixable by the
         operator, mapped to 400 at the manual endpoint. */
      | 'group_unbound' | 'no_lines' | 'line_ungrouped'; reason?: string };

export async function postPiAccounting(sb: any, invoiceNumber: string): Promise<PostPiResult> {
  const { data: piRaw, error } = await sb
    .from('purchase_invoices')
    .select('id, invoice_number, invoice_date, supplier_id, total_sen, currency, exchange_rate, company_id, migrated_no_stock, opening_balance, purchase_order_id, grn_id, suppliers(code, name, control_account)')
    .eq('invoice_number', invoiceNumber)
    .single();
  if (error || !piRaw) return { ok: false, status: 'invoice_not_found' };

  /* MIGRATED PAPERWORK POSTS NO JOURNAL (migration 0280). This invoice mirrors
     one AutoCount already raised, and AutoCount already booked the payable
     behind it. Posting Dr INVENTORY / Cr AP here would count the same money in two
     books. The guard lives in this function rather than at its call sites so
     every caller — the confirm handler, resyncPiAccounting, any future one — is
     covered by construction. */
  if ((piRaw as unknown as { migrated_no_stock?: boolean | null }).migrated_no_stock === true) {
    return { ok: true, status: 'migrated_source' };
  }
  /* An opening bill (Conts, migration 0136): what the company still owed on the day before the books start is in the
     OPENING journal's Cr AP already; the bill is here for the creditor ageing and the voucher that pays it. */
  if ((piRaw as unknown as { opening_balance?: boolean | null }).opening_balance === true) {
    return { ok: true, status: 'opening_document' };
  }
  // Cast through `unknown` — Supabase JS without generated types returns
  // `GenericStringError` from `.select(string).single()` even when data is
  // populated. Project-wide pattern; see routes/admin.ts L97.
  const pi = piRaw as unknown as {
    id: string;
    invoice_number: string;
    invoice_date: string;
    supplier_id: string | null;
    total_sen: number;
    currency: string | null;
    exchange_rate: string | number | null;
    company_id: number | null;
    suppliers: { code: string | null; name: string | null } | null;
  };

  {
    const ls = await loadLedgerSettings(sb, pi.company_id ?? null);
    if (!ls.ok) return { ok: false, status: 'post_failed', reason: 'The ledger settings could not be read.' };
    if (isBeforeLedgerStart(pi.invoice_date, ls.settings)) {
      return { ok: true, status: 'before_ledger_start', ledgerStartDate: ls.settings.ledgerStartDate as string };
    }
  }

  /* Multi-currency AP (migration 0082) — the PI's total_sen is in the PI's OWN
     currency (RMB / USD / SGD / MYR). The GL must be MYR, so convert AT POST TIME:
     exchange_rate = MYR per 1 unit of `currency` (1 for MYR). The PI row is
     untouched — only the JE legs below carry the converted amount. For an MYR PI
     the rate is 1, so this is a no-op (totalSen unchanged) and existing MYR GL
     behaviour is byte-for-byte identical. The single Dr/Cr pair post the SAME
     figure, so the JE always balances. */
  const foreignTotalSen = Number(pi.total_sen);
  if (foreignTotalSen <= 0) return { ok: false, status: 'zero_total' };
  const totalSen = toMyrSen(foreignTotalSen, pi.exchange_rate); // MYR posted to the GL

  const supplier = pi.suppliers ?? { code: null, name: null };
  // Multi-company (mig 0061): the JE + its lines belong to the PI's company.
  const companyId = pi.company_id ?? null;

  /* WHICH PURCHASE ACCOUNT each ringgit belongs to (GL redesign item 2,
     owner 2026-09-05): the invoice's lines carry their product group, the
     registry carries the group's account, and the entry debits one line per
     group. An invoice whose group is not bound REFUSES by name — the owner's
     own rule (挡下来提醒我去绑). The split itself — case-fold, the two
     refusals, FX once per group, the remainder on the largest group — is
     acc/item-group-split, the one home the sales side (docs/bugs/0829)
     shares. */
  const { data: itemsRaw, error: itemsErr } = await sb
    .from('purchase_invoice_items')
    .select('item_code, item_group, account_code, line_total_sen')
    .eq('purchase_invoice_id', pi.id);
  if (itemsErr) return { ok: false, status: 'post_failed', reason: `PI lines: ${itemsErr.message}` };
  const split = await splitByItemGroup(sb, {
    companyId,
    docNo: pi.invoice_number,
    items: (itemsRaw ?? []) as Array<{ item_code: string | null; item_group: string | null; account_code: string | null; line_total_sen: number | null }>,
    account: 'purchase_account',
    myrSen: (sen) => toMyrSen(sen, pi.exchange_rate),
    totalSen,
  });
  if (!split.ok) return { ok: false, status: split.status, reason: split.reason };

  /* Through the ONE gate (acc/engine). The engine owns the idempotency guard
     (fails closed on a read blip — a blip must never book a SECOND payable),
     the je_no mint, and the write sequence; this function owns the PI
     specifics: the fetch, the migrated guard, FX, and the rule's lines. */
  /* The projects the purchase was for (its PO's, else its GRN's): the renovation completion % reads booked cost by them. */
  const bought = companyId != null
    ? await projectsOfPurchaseInvoice(sb, companyId, piRaw as { purchase_order_id?: string | null; grn_id?: string | null })
    : [];
  const groupDebits = split.groups.flatMap((g) => spreadOverProjects(g.myrSen, bought).map((part) => ({ ...g, myrSen: part.sen, projectId: part.projectId })));
  const roles = await resolveRoles(sb, companyId);
  const r = await postJournal(sb, {
    companyId,
    entryDate: pi.invoice_date,
    sourceType: 'PI',
    sourceDocNo: pi.invoice_number,
    narration: `Purchase invoice ${pi.invoice_number} — ${supplier.name ?? ''}`,
    lines: piLines(roles, pi, supplier, groupDebits),
  });
  if (r.ok) {
    if (r.status === 'already_posted') return { ok: true, status: 'already_posted', jeNo: r.jeNo, jeId: r.jeId };
    return { ok: true, status: 'posted', jeNo: r.jeNo, jeId: r.jeId, totalSen };
  }
  if (r.status === 'idempotency_read_failed') {
    /* eslint-disable-next-line no-console */
    console.error('[pi-accounting] idempotency read failed — PI NOT posted:', invoiceNumber, r.reason);
    return { ok: false, status: 'post_failed', reason: r.reason };
  }
  if (r.status === 'je_insert_failed' || r.status === 'lines_insert_failed' || r.status === 'post_failed') {
    return { ok: false, status: r.status, reason: r.reason };
  }
  return { ok: false, status: 'post_failed', reason: `${r.status}: ${r.reason ?? ''}` };
}

export const postPiHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const invoiceNumber = String(c.req.param('invoiceNumber'));
  const sb = c.get('supabase');

  /* LEAK GUARD (DRAFT, PI two-state — 2026-06-25 anchoring diff vs 2990) — a DRAFT
     PI has committed no AP/GL; the manual re-post endpoint must refuse it, or an
     operator could post a draft's payables out-of-band (the PI route's confirm
     transition is the ONLY path that should post a draft). postPiAccounting does not
     check status, so the guard lives here at the caller — mirrors the /post/si DRAFT
     guard.

     Company scope (owner audit 2026-07-22): same treatment as /post/si — pin
     the invoice_number lookup to the active company so a future prefix
     collision or a HOUZS_OWNS_2990 flip can't post AP against the wrong
     company's books. */
  {
    const { data: pi } = await scopeToCompany(
      sb.from('purchase_invoices').select('status').eq('invoice_number', invoiceNumber),
      c,
    ).maybeSingle();
    if (!pi) return c.json({ error: 'invoice_not_found' }, 404);
    if ((pi as { status?: string }).status === 'DRAFT') {
      return c.json({ error: 'not_postable', message: 'PI is a draft — confirm it (DRAFT → Posted) before posting payables.' }, 409);
    }
  }

  const r = await postPiAccounting(sb, invoiceNumber);
  if (r.ok && r.status === 'migrated_source') {
    return c.json({ ok: true, status: 'migrated_source', posted: false, message: MIGRATED_NO_GL_MESSAGE });
  }
  if (r.ok && r.status === 'opening_document') return c.json({ ok: true, status: 'opening_document', posted: false, message: OPENING_NO_GL_MESSAGE });
  if (r.ok && r.status === 'before_ledger_start') return c.json({ error: beforeLedgerStartMessage(r.ledgerStartDate) }, 409);
  if (r.ok && r.status === 'already_posted') {
    return c.json({ error: 'already_posted', existingJe: { id: r.jeId, je_no: r.jeNo } }, 409);
  }
  if (r.ok) return c.json({ ok: true, jeNo: r.jeNo, jeId: r.jeId, totalSen: r.totalSen });
  if (r.status === 'invoice_not_found') return c.json({ error: 'invoice_not_found' }, 404);
  if (r.status === 'zero_total') return c.json({ error: 'zero_total' }, 400);
  /* The operator can FIX these (bind the group / repair the line) — a 400
     with the sentence, not a 500 that reads as "the system broke". */
  if (r.status === 'group_unbound' || r.status === 'no_lines' || r.status === 'line_ungrouped') {
    return c.json({ error: r.status, message: r.reason }, 400);
  }
  return c.json({ error: r.status, reason: r.reason }, 500);
};
accounting.post('/post/pi/:invoiceNumber', postPiHandler);

/* ════════════════════════════════════════════════════════════════════════
   PI accounting reversal (bug #5) — mirror of reverseSiRevenue
   ────────────────────────────────────────────────────────────────────────
   PI posting writes Dr <group purchase accounts> / Cr AP (Dr INVENTORY in
   entries posted before 2026-09-05). On PI cancel we
   must trace that back ("取消 PI 要追溯回去") with a contra JE that nets the
   original to zero + flags the original `reversed = true`, so payables +
   inventory value stop being overstated. The balance views only count
   `posted = TRUE AND reversed = FALSE` (migration 0052), so the reversing entry
   exactly cancels the original — net GL impact zero.

   IDEMPOTENT: keyed on the original JE's `reversed` flag AND on the existence of
   a reversing JE (source_type='PI_REVERSAL', source_doc_no=invoice_number).
   Re-cancelling / retries / a second cancel PATCH all no-op. Best-effort
   (audit-DLQ pattern): the caller logs but never un-cancels the PI on failure. */
export async function reversePiAccounting(
  sb: any,
  invoiceNumber: string,
  opts: {
    /** The contra's entry_date. A CANCEL leaves it out — a void happens when
        it happens (today, MYT). A RESHAPE (the periodic backfill re-posting
        an old-shape entry) passes the original's own date, so the month the
        invoice lives in cancels within itself: the owner's 照理应该根据 PI 的
        日期 (2026-09-06, bug 0647 — 19 contras had landed in September and
        left July/August's stock and AP over-stated until then). */
    entryDate?: string;
  } = {},
): Promise<{ ok: boolean; status: string; jeNo?: string; jeId?: string; reason?: string }> {
  /* Through the ONE gate (acc/engine): find the ACTIVE PI JE, write a faithful
     contra (same accounts + parties, sides swapped), post it, flag the
     original. The engine fails CLOSED on every read - a failed lookup must
     never read as "nothing to reverse" while Dr Inventory / Cr Payables stays
     live against a cancelled invoice. Fallback (line-less original) mirrors
     the historical canonical contra: Dr AP / Cr Inventory. */
  return reverseJournal(sb, {
    sourceType: 'PI',
    sourceDocNo: invoiceNumber,
    narration: (orig) => `Reversal of ${orig.je_no} — Purchase invoice ${invoiceNumber} cancelled`,
    entryDate: opts.entryDate ?? todayMyt(),
    fallbackLines: (totalSen) => [
      { accountCode: DEFAULT_ROLE_CODES.AP, debitSen: totalSen, creditSen: 0, notes: `Reverse AP ${invoiceNumber}` },
      { accountCode: DEFAULT_ROLE_CODES.INVENTORY, debitSen: 0, creditSen: totalSen, notes: `Reverse inventory ${invoiceNumber}` },
    ],
  });
}

/* ── resyncPiAccounting (2026-06-01) — re-align a posted PI's GL after a line edit
   Wei Siang chose "auto void the stale entry + re-post at the new amount". UNLIKE
   the SI side, a PI does NOT auto-post on create — it only has a JE once someone
   manually posts it from the accounting page. So this NEVER auto-creates a JE: it
   only fires when an ACTIVE PI JE already exists and its total no longer matches
   the invoice. Idempotent + best-effort. */
export async function resyncPiAccounting(
  sb: any,
  invoiceNumber: string,
  /** `force`: re-post though the total is the same — a line's account changed (chew, 2 Dec 2026). The contra is then
      dated as the entry it voids, so the invoice's month cancels within itself. */
  opts: { force?: boolean } = {},
): Promise<{ ok: boolean; status: string; reason?: string }> {
  const { data: jeRows, error: jeRowsErr } = await sb
    .from('journal_entries')
    .select('id, total_debit_sen, reversed, entry_date')
    .eq('source_type', 'PI')
    .eq('source_doc_no', invoiceNumber);
  if (jeRowsErr) return { ok: false, status: 'resync_read_failed', reason: `jeRows: ${jeRowsErr.message}` };
  const active = ((jeRows ?? []) as Array<{ id: string; total_debit_sen: number; reversed: boolean | null; entry_date?: string | null }>)
    .find((r) => !r.reversed);
  // Not posted to the GL yet → nothing to keep in sync (PI posts only on demand).
  if (!active) return { ok: true, status: 'not_posted' };

  /* #690 flagged this read as folding "a blip into a changed total and churns a
     void+repost". It is worse than that: there is no repost. A blip leaves `pi`
     null, newTotal folds to 0, the live JE is reversed, and `newTotal <= 0` then
     returns 'reversed_to_zero' BEFORE postPiAccounting is reached — so a healthy
     PI silently loses its payable on a line edit and the caller is told ok.
     `error === null && pi === null` (invoice genuinely gone) keeps voiding, as
     today. */
  const { data: pi, error: piErr } = await sb
    .from('purchase_invoices')
    .select('total_sen, exchange_rate')
    .eq('invoice_number', invoiceNumber)
    .maybeSingle();
  if (piErr) return { ok: false, status: 'resync_read_failed', reason: `pi: ${piErr.message}` };
  const piRow = pi as { total_sen?: number; exchange_rate?: string | number | null } | null;
  // Migration 0082 — the posted JE is in MYR; compare against the MYR-equivalent
  // of the (foreign) PI total so a foreign PI doesn't churn a void+repost every
  // edit. MYR ⇒ rate 1, so newTotal === total_sen (unchanged behaviour).
  const newTotal = toMyrSen(Number(piRow?.total_sen ?? 0), safeRate(piRow?.exchange_rate));
  if (!opts.force && Number(active.total_debit_sen) === newTotal) return { ok: true, status: 'unchanged' };

  // Total (or a line's account) changed → void the stale JE, then re-post.
  const rev = await reversePiAccounting(sb, invoiceNumber, opts.force && active.entry_date ? { entryDate: String(active.entry_date).slice(0, 10) } : undefined);
  if (!rev.ok) return { ok: false, status: rev.status, reason: rev.reason };
  if (newTotal <= 0) return { ok: true, status: 'reversed_to_zero' };
  const post = await postPiAccounting(sb, invoiceNumber);
  return post.ok ? { ok: true, status: 'resynced' } : { ok: false, status: post.status, reason: (post as { reason?: string }).reason };
}

/* ════════════════════════════════════════════════════════════════════════
   GL stream + balances + aging
   ════════════════════════════════════════════════════════════════════════ */

/* Exported for the contract test (glStreamSkipsReversalPairs.test.ts): the
   stream is asserted through a bare Hono app, the way controlCheckHandler is. */
export const glStreamHandler = async (c: any) => {
  const sb = c.get('supabase');
  const accountCode = c.req.query('accountCode');
  const from = c.req.query('from');
  const to = c.req.query('to');
  /* A reversed entry and its contra are one correction, not two movements: the
     stream leaves both out unless the reader asks to see them (docs/bugs/0923;
     the journal list still marks the original). The view exposes both flags
     (mig 0290), so the rows that come back carry them for the screen's mark. */
  const showReversed = ['1', 'true'].includes(String(c.req.query('showReversed') ?? ''));

  // PostgREST's 1000-row cap silently truncated the GL export — page through so
  // a wide account/date range exports every entry, not just the first 1000.
  const { data, error } = await paginateAll((pFrom, pTo) => {
    let q = sb.from('v_gl_entries').select('*');
    q = scopeToCompany(q, c); // multi-company: isolate GL lines to the active company (view exposes company_id, mig 0106)
    if (accountCode) q = q.eq('account_code', accountCode);
    if (from)        q = q.gte('entry_date', from);
    if (to)          q = q.lte('entry_date', to);
    return q.range(pFrom, pTo);
  });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = (data ?? []) as Array<{ reversed?: boolean | null; reversed_by_je?: string | null }>;
  return c.json({ glEntries: showReversed ? rows : rows.filter((r) => !isReversalPair(r)) });
};
accounting.get('/gl', glStreamHandler);
/* The General Ledger the AutoCount way — per-account blocks, balance b/f,
   running balance, the journal's references (docs/bugs/0924). Handler in
   accounting-ledger.ts. */
accounting.get('/gl/ledger', ledgerReport);

/* Exported for its test (balancesByDepartment.test.ts). */
export const balancesHandler = async (c: any) => {
  const sb = c.get('supabase');
  const department = departmentQuery(c.req.query('department'));
  if (department === false) return c.json(BAD_DEPARTMENT, 400);
  /* A date (spec 3.7): ?to= is "as at" that day; ?from= as well reads only that period's movements. */
  const from = String(c.req.query('from') ?? '').trim() || null;
  const to = String(c.req.query('to') ?? '').trim() || null;
  if ((from && !isIsoDay(from)) || (to && !isIsoDay(to)) || (from && to && from > to)) {
    return c.json({ error: 'bad_range', message: 'from and to must be real dates (YYYY-MM-DD), from no later than to.' }, 400);
  }
  if (department || from || to) return rangeBalances(c, sb, { department, from, to });
  // PostgREST's 1000-row cap silently truncated the balance list — page through
  // so every account balance is returned, not just the first 1000.
  const { data, error } = await paginateAll((from, to) => scopeToCompany(sb
    .from('v_account_balances')
    .select('*'), c) // multi-company: isolate balances to the active company (view exposes company_id, mig 0106)
    .range(from, to));
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ balances: data ?? [] });
};
accounting.get('/balances', balancesHandler);

/** A real calendar day, YYYY-MM-DD. */
const isIsoDay = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** The trial balance for a department and/or a date (Conts, spec 3.5 and 3.7), in v_account_balances's own shape:
    every account of the chart, the posted lines in range summed (a reversal pair in neither, as the view leaves
    them out). */
async function rangeBalances(c: any, sb: any, q: { department: Department | null; from: string | null; to: string | null }): Promise<Response> {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const [accs, sums] = await Promise.all([loadAccounts(sb, co.companyId), loadSums(sb, co.companyId, q.from, q.to, q.department)]);
  if (!accs.ok) return c.json({ error: 'load_failed', reason: accs.reason }, 500);
  if (!sums.ok) return c.json({ error: 'load_failed', reason: sums.reason }, 500);
  const byCode = new Map(sums.sums.map((r) => [r.code, r]));
  const balances = [...accs.accounts].sort((a, b) => a.account_code.localeCompare(b.account_code)).map((a) => {
    const dr = byCode.get(a.account_code)?.drSen ?? 0;
    const cr = byCode.get(a.account_code)?.crSen ?? 0;
    return {
      account_code: a.account_code, account_name: a.account_name ?? null, account_type: a.account_type,
      total_debit_sen: dr, total_credit_sen: cr,
      balance_sen: a.account_type === 'ASSET' || a.account_type === 'EXPENSE' ? dr - cr : cr - dr,
      company_id: co.companyId,
    };
  });
  return c.json({ balances });
}

/* AR aging / AP aging (Conts, ported from Houzs 21 Nov 2026): the formal debtor and creditor aging, built from the
   control accounts' own lines (conts/aging-routes.ts), so it ties to the general ledger to the sen. It replaced the
   reads of v_ar_aging / v_ap_aging, which aged the documents' paid_sen and could disagree with the books (an opening
   balance, a contract posted at signing, a claim on a supplier control were not in them). */
accounting.get('/ar-aging', arAgingHandler);
accounting.get('/ap-aging', apAgingHandler);

/* ════════════════════════════════════════════════════════════════════════
   Phase 1 — chart management, manual-JV reversal, control-account self-check
   ════════════════════════════════════════════════════════════════════════ */

const ACCOUNT_TYPES = new Set(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']);

/* POST /accounts — add an account to the ACTIVE company's chart. */
accounting.post('/accounts', async (c) => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to manage the chart of accounts." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }

  const code = String(body.accountCode ?? '').trim();
  const name = String(body.accountName ?? '').trim();
  const type = String(body.accountType ?? '').trim().toUpperCase();
  const parent = body.parentCode ? String(body.parentCode).trim() : null;
  if (!code) return c.json({ error: 'code_required' }, 400);
  if (!name) return c.json({ error: 'name_required' }, 400);
  if (!ACCOUNT_TYPES.has(type)) return c.json({ error: 'bad_type', message: 'Choose an account type: Asset, Liability, Equity, Income or Expense.' }, 400);

  const sb = c.get('supabase');
  if (parent) {
    const { data: p, error: pErr } = await sb.from('accounts').select('account_code, account_type')
      .eq('company_id', co.companyId).eq('account_code', parent).maybeSingle();
    if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
    if (!p) return c.json({ error: 'parent_not_found', message: `Parent ${parent} does not exist in this company's chart` }, 400);
    if ((p as { account_type?: string }).account_type !== type) {
      return c.json({ error: 'parent_type_mismatch', message: 'A child must carry the same type as its parent' }, 400);
    }
  }
  const { data: dup, error: dupErr } = await sb.from('accounts').select('account_code')
    .eq('company_id', co.companyId).eq('account_code', code).maybeSingle();
  if (dupErr) return c.json({ error: 'load_failed', reason: dupErr.message }, 500);
  if (dup) return c.json({ error: 'code_exists' }, 409);

  const { data: created, error } = await sb.from('accounts')
    .insert({
      company_id: co.companyId, account_code: code, account_name: name, account_type: type, parent_code: parent, is_active: true,
      /* The per-company door names no section: the type's default shelf,
         the same rule the migration seeded with. The chart page's own door
         (accounting-chart.ts) takes the section explicitly. */
      section: defaultSectionFor(type, code),
    })
    .select('account_code, account_name, account_type, parent_code, is_active')
    .single();
  if (error) return c.json({ error: 'insert_failed', reason: error.message }, 500);
  return c.json({ account: created }, 201);
});

/* PATCH /accounts/:code — rename / re-parent / activate-deactivate. The CODE
   itself is immutable: history references it, and a deactivated row is the
   alias record a rename leaves behind (brief 2.9). */
accounting.patch('/accounts/:code', async (c) => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to manage the chart of accounts." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const code = c.req.param('code');
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }

  const sb = c.get('supabase');
  const { data: existing, error: exErr } = await sb.from('accounts').select('account_code, account_name, parent_code, is_active, account_type')
    .eq('company_id', co.companyId).eq('account_code', code).maybeSingle();
  if (exErr) return c.json({ error: 'load_failed', reason: exErr.message }, 500);
  if (!existing) return c.json(NOT_THIS_COMPANY, 404);

  const patch: Record<string, unknown> = {};
  if (body.accountName != null) {
    const name = String(body.accountName).trim();
    if (!name) return c.json({ error: 'name_required' }, 400);
    patch.account_name = name;
  }
  if (body.parentCode !== undefined) {
    const parent = body.parentCode ? String(body.parentCode).trim() : null;
    if (parent === code) return c.json({ error: 'parent_self' }, 400);
    if (parent) {
      const { data: p, error: pErr } = await sb.from('accounts').select('account_code, account_type')
        .eq('company_id', co.companyId).eq('account_code', parent).maybeSingle();
      if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
      if (!p) return c.json({ error: 'parent_not_found' }, 400);
      if ((p as { account_type?: string }).account_type !== (existing as { account_type?: string }).account_type) {
        return c.json({ error: 'parent_type_mismatch' }, 400);
      }
    }
    patch.parent_code = parent;
  }
  if (body.isActive !== undefined) {
    const active = body.isActive === true;
    if (!active) {
      /* Deactivating a PARENT would orphan its children's grouping, and
         deactivating a ROLE account would stop the posting rules dead —
         refuse both, and say why. */
      const { data: kids, error: kidsErr } = await sb.from('accounts').select('account_code')
        .eq('company_id', co.companyId).eq('parent_code', code).eq('is_active', true).limit(1);
      if (kidsErr) return c.json({ error: 'load_failed', reason: kidsErr.message }, 500);
      if (kids && kids.length > 0) return c.json({ error: 'has_active_children' }, 409);
      const { data: role, error: roleErr } = await sb.from('acc_account_roles').select('role')
        .eq('company_id', co.companyId).eq('account_code', code).maybeSingle();
      if (roleErr) return c.json({ error: 'load_failed', reason: roleErr.message }, 500);
      if (role) return c.json({ error: 'role_account', message: `This account is the ${(role as { role?: string }).role} role account - repoint the role first` }, 409);
    }
    patch.is_active = active;
  }
  if (Object.keys(patch).length === 0) return c.json({ error: 'nothing_to_update' }, 400);

  const { data: updated, error } = await sb.from('accounts').update(patch)
    .eq('company_id', co.companyId).eq('account_code', code)
    .select('account_code, account_name, account_type, parent_code, is_active')
    .maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  return c.json({ account: updated });
});

/* POST /journal-entries/:id/reverse — void a MANUAL journal with a contra.
   Document-sourced entries are NOT reversible here: cancel the document and
   its own flow writes the contra (one lifecycle per document, brief 2.8). */
export const journalEntryReverseHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const id = c.req.param('id');
  const sb = c.get('supabase');

  const { data: je, error: jeLoadErr } = await scopeToCompanyId(
    sb.from('journal_entries').select('id, je_no, source_type, posted, reversed, entry_date').eq('id', id),
    co.companyId,
  ).maybeSingle();
  if (jeLoadErr) return c.json({ error: 'load_failed', reason: jeLoadErr.message }, 500);
  if (!je) return c.json(NOT_THIS_COMPANY, 404);
  const row = je as { je_no: string; source_type: string; posted?: boolean; reversed?: boolean; entry_date?: string };
  if (row.source_type !== 'MANUAL') {
    return c.json({ error: 'not_manual', message: 'Only manual journals reverse here - cancel the source document instead.' }, 409);
  }
  if (row.posted !== true) return c.json({ error: 'not_posted', message: 'A draft has booked nothing - post it first or leave it.' }, 409);
  if (row.reversed === true) return c.json({ error: 'already_reversed' }, 409);
  /* The contra is dated today; neither it nor an entry before the books start
     is written (Conts) — say so rather than answer done. */
  const refused = await ledgerDatesRefusal(sb, co.companyId, [row.entry_date, todayMyt()]);
  if (refused) return c.json({ error: refused.error }, refused.failed ? 500 : 409);

  const trail = await openTrail(c, 'JOURNAL_ENTRY', 'REVERSE', co.companyId, id);
  if ('resp' in trail) return trail.resp;
  const r = await reverseJournal(sb, {
    sourceType: 'MANUAL',
    jeId: id,
    companyId: co.companyId,
    narration: (orig) => `Reversal of ${orig.je_no} - manual journal voided`,
  });
  if (!r.ok) return c.json({ error: r.status, reason: r.reason }, 500);
  if (r.status === 'reversed') await trail.keep('REVERSE', { changes: [fieldChange('reversalJeNo', null, r.jeNo)] });
  return c.json({ ok: true, ...('jeNo' in r ? { jeNo: r.jeNo, jeId: r.jeId } : {}), status: r.status });
};
accounting.post('/journal-entries/:id/reverse', journalEntryReverseHandler);

/* A manual draft thrown away (acc/draft-journal.ts): it booked nothing, so there is nothing to reverse. */
export const journalEntryDiscardHandler = async (c: AccCtx): Promise<Response> => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const id = String(c.req.param('id') ?? '');
  const trail = await openTrail(c, 'JOURNAL_ENTRY', 'DELETE', co.companyId, id);
  if ('resp' in trail) return trail.resp;
  const r = await discardDraftJournal(c.get('supabase'), co.companyId, id);
  if (!r.ok) return c.json({ error: r.error }, r.status);
  await trail.keep('DELETE');
  return c.json(r);
};
accounting.delete('/journal-entries/:id', journalEntryDiscardHandler);

/* GET /control-check — reconciliation layer 1 (brief 3.5): control account
   vs the documents that are supposed to explain it, named to the doc.

   For each control role (AR from SI documents, AP from PI documents) it
   reports DRIFT docs (document total != its ACTIVE journal total, including
   a confirmed doc with NO journal and a journal whose doc is gone) and
   FOREIGN lines (control-account lines from a source no rule maps there).
   Sums run over POSTED, non-reversed entries — the same predicate every
   balance view uses. */
/* Exported so a test can mount it on a bare app, the same reason
   postJournalEntryHandler above is: the router carries supabaseAuth, which
   cannot run without Worker bindings. */
export const controlCheckHandler = async (c: any) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const companyId = co.companyId;
  const roles = await resolveRoles(sb, companyId);

  type Drift = { docNo: string; docTotalSen: number; jeTotalSen: number; diffSen: number; note: string };
  type Foreign = { jeNo: string; sourceType: string; debitSen: number; creditSen: number };
  type CheckOk = { role: string; accountCode: string; glBalanceSen: number; driftDocs: Drift[]; foreignLines: Foreign[]; ok: boolean };
  type CheckErr = { role: string; accountCode: string; error: string };

  /* walkDocs false: a further control of the same kind (Conts) — the per-document walk runs once, on the role's own
     control; the further ones contribute their balance and any foreign line. */
  const runCheck = async (role: 'AR' | 'AP' | 'AP_OTHER' | 'AR_OTHER', accountCode: string, walkDocs = true): Promise<CheckOk | CheckErr> => {
    const expectedSource = role === 'AR' ? 'SI' : 'PI';
    /* AP_OTHER (405-0000, the 2026-09-03 split) and AR_OTHER (305-0000, the
       Other Debtors module): the document↔journal drift walk below is
       per-DOCUMENT and control-agnostic — the AP arm already covers every PI
       once, and a debtor bill cannot exist without its journal (the create is
       atomic). These arms contribute what IS control-specific: the GL balance
       and any foreign line parked on the control. */
    const docDrift = walkDocs && role !== 'AP_OTHER' && role !== 'AR_OTHER';

    const jeByDoc = new Map<string, { id: string; jeTotal: number }>();
    if (docDrift) {
      const { data: jes, error: jesErr } = await sb.from('journal_entries')
        .select('id, je_no, source_doc_no, total_debit_sen')
        .eq('company_id', companyId).eq('source_type', expectedSource)
        .eq('posted', true).eq('reversed', false);
      if (jesErr) return { role, accountCode, error: jesErr.message };
      for (const j of (jes ?? []) as Array<{ id: string; source_doc_no: string | null; total_debit_sen: number }>) {
        if (j.source_doc_no) jeByDoc.set(j.source_doc_no, { id: j.id, jeTotal: Number(j.total_debit_sen ?? 0) });
      }
    }

    const drift: Drift[] = [];
    if (role === 'AR' && docDrift) {
      const { data, error } = await sb.from('sales_invoices')
        .select('invoice_number, total_sen, status, migrated_no_stock, opening_balance, so_doc_no')
        .eq('company_id', companyId);
      if (error) return { role, accountCode, error: error.message };
      const docs = (data ?? []) as Array<{ invoice_number: string; total_sen: number; status: string | null; migrated_no_stock: boolean | null; opening_balance?: boolean | null; so_doc_no?: string | null }>;
      /* A renovation invoice is compared with what its journal took off the contract's advance (acc/reno-ledger). */
      const taken = await advanceTaken(sb, docs.flatMap((d) => {
        const je = jeByDoc.get(d.invoice_number);
        return je && d.so_doc_no && je.jeTotal !== Number(d.total_sen) ? [{ jeId: je.id, soDocNo: d.so_doc_no }] : [];
      }));
      if (!taken.ok) return { role, accountCode, error: taken.reason };
      for (const je of jeByDoc.values()) je.jeTotal = taken.byJe.get(je.id) ?? je.jeTotal;
      for (const d of docs) {
        const s = (d.status ?? '').toUpperCase();
        const je = jeByDoc.get(d.invoice_number);
        /* An opening document (migration 0136) posts no journal of its own: its money is in the OPENING entry. */
        if (d.migrated_no_stock === true || d.opening_balance === true || s === 'DRAFT' || s === 'CANCELLED') {
          if (je) drift.push({ docNo: d.invoice_number, docTotalSen: 0, jeTotalSen: je.jeTotal, diffSen: je.jeTotal, note: `journal active but document is ${d.migrated_no_stock ? 'migrated' : d.opening_balance ? 'an opening balance' : s}` });
          jeByDoc.delete(d.invoice_number);
          continue;
        }
        const docTotal = Number(d.total_sen ?? 0);
        if (!je) {
          if (docTotal > 0) drift.push({ docNo: d.invoice_number, docTotalSen: docTotal, jeTotalSen: 0, diffSen: -docTotal, note: 'document has no active journal' });
        } else {
          if (je.jeTotal !== docTotal) drift.push({ docNo: d.invoice_number, docTotalSen: docTotal, jeTotalSen: je.jeTotal, diffSen: je.jeTotal - docTotal, note: 'journal total differs from document total' });
          jeByDoc.delete(d.invoice_number);
        }
      }
    } else if (docDrift) {
      const { data: docs, error } = await sb.from('purchase_invoices')
        .select('invoice_number, total_sen, exchange_rate, status, migrated_no_stock, opening_balance')
        .eq('company_id', companyId);
      if (error) return { role, accountCode, error: error.message };
      for (const d of (docs ?? []) as Array<{ invoice_number: string; total_sen: number; exchange_rate: string | number | null; status: string | null; migrated_no_stock: boolean | null; opening_balance?: boolean | null }>) {
        const s = (d.status ?? '').toUpperCase();
        const je = jeByDoc.get(d.invoice_number);
        /* An opening document (migration 0136) posts no journal of its own: its money is in the OPENING entry. */
        if (d.migrated_no_stock === true || d.opening_balance === true || s === 'DRAFT' || s === 'CANCELLED') {
          if (je) drift.push({ docNo: d.invoice_number, docTotalSen: 0, jeTotalSen: je.jeTotal, diffSen: je.jeTotal, note: `journal active but document is ${d.migrated_no_stock ? 'migrated' : d.opening_balance ? 'an opening balance' : s}` });
          jeByDoc.delete(d.invoice_number);
          continue;
        }
        /* A confirmed PI with no active journal IS drift, and this arm used to
           skip it — the AR arm four lines up reports the identical shape. The
           skip carried two reasons and BOTH are false: a PI does not "post on
           demand" (postPurchaseInvoiceHandler calls postPiAccounting on both of
           its arms, so a confirm that reaches this state had its post FAIL), and
           v_ap_aging is not "the place that surfaces unposted PIs" — that view
           selects from purchase_invoices alone and never joins journal_entries,
           so it has no notion of posted at all.

           Found live 2026-08-22: HC-PI-2608-002 and -003 both confirmed with no
           journal, AP CLEAN, while AR reported HC-SI-2608-002 for the same
           thing. The one check built to catch it was the one that couldn't.

           `docTotal > 0` mirrors AR: postPiAccounting refuses a zero total
           (`zero_total`), so a zero-value invoice legitimately has no journal. */
        const docTotal = toMyrSen(Number(d.total_sen ?? 0), safeRate(d.exchange_rate));
        if (!je) {
          if (docTotal > 0) drift.push({ docNo: d.invoice_number, docTotalSen: docTotal, jeTotalSen: 0, diffSen: -docTotal, note: 'document has no active journal' });
          continue;
        }
        if (je.jeTotal !== docTotal) drift.push({ docNo: d.invoice_number, docTotalSen: docTotal, jeTotalSen: je.jeTotal, diffSen: je.jeTotal - docTotal, note: 'journal total differs from document total (MYR)' });
        jeByDoc.delete(d.invoice_number);
      }
    }
    for (const [docNo, je] of jeByDoc) {
      drift.push({ docNo, docTotalSen: 0, jeTotalSen: je.jeTotal, diffSen: je.jeTotal, note: 'journal active but document not found' });
    }

    /* AP INVOICES (the non-stock supplier bills, 2026-09-06) — source API, on
       either creditor control by the supplier's code. The AP arm walks them
       once, the same shape as the PIs above (docs/bugs/0654: they were not
       walked at all, and their journals read as foreign lines below). */
    if (role === 'AP' && walkDocs) {
      const { data: apiJes, error: apiJesErr } = await sb.from('journal_entries')
        .select('id, je_no, source_doc_no, total_debit_sen')
        .eq('company_id', companyId).eq('source_type', 'API')
        .eq('posted', true).eq('reversed', false);
      if (apiJesErr) return { role, accountCode, error: apiJesErr.message };
      const apiByDoc = new Map<string, number>();
      const apiRows = (apiJes ?? []) as Array<{ id: string; source_doc_no: string | null; total_debit_sen: number }>;
      for (const j of apiRows) {
        if (j.source_doc_no && !isChangeEntry(j.source_doc_no)) apiByDoc.set(j.source_doc_no, Number(j.total_debit_sen ?? 0));
      }
      /* Conts: what a revised document changed on a bill stands beside its entry; the bill is worth both. Read on the
         supplier's side, up or down. */
      const changeOf = new Map(apiRows.filter((j) => j.source_doc_no && isChangeEntry(j.source_doc_no)).map((j) => [j.id, billOfEntry(j.source_doc_no!)]));
      if (changeOf.size > 0) {
        const { data: moved, error: movedErr } = await sb.from('journal_entry_lines').select('journal_entry_id, debit_sen, credit_sen').in('journal_entry_id', [...changeOf.keys()]).eq('party_type', 'SUPPLIER');
        if (movedErr) return { role, accountCode, error: movedErr.message };
        for (const l of (moved ?? []) as Array<{ journal_entry_id: string; debit_sen: number | null; credit_sen: number | null }>) {
          const bill = changeOf.get(l.journal_entry_id)!;
          apiByDoc.set(bill, (apiByDoc.get(bill) ?? 0) + Number(l.credit_sen ?? 0) - Number(l.debit_sen ?? 0));
        }
      }
      const { data: bills, error: billsErr } = await sb.from('ap_invoices')
        .select('invoice_number, total_sen, status')
        .eq('company_id', companyId);
      if (billsErr) return { role, accountCode, error: billsErr.message };
      for (const b of (bills ?? []) as Array<{ invoice_number: string; total_sen: number; status: string | null }>) {
        const s = (b.status ?? '').toUpperCase();
        const jeTotal = apiByDoc.get(b.invoice_number);
        if (s === 'DRAFT' || s === 'CANCELLED') {
          if (jeTotal != null) drift.push({ docNo: b.invoice_number, docTotalSen: 0, jeTotalSen: jeTotal, diffSen: jeTotal, note: `journal active but document is ${s}` });
          apiByDoc.delete(b.invoice_number);
          continue;
        }
        const docTotal = Number(b.total_sen ?? 0);
        if (jeTotal == null) {
          if (docTotal > 0) drift.push({ docNo: b.invoice_number, docTotalSen: docTotal, jeTotalSen: 0, diffSen: -docTotal, note: 'document has no active journal' });
          continue;
        }
        if (jeTotal !== docTotal) drift.push({ docNo: b.invoice_number, docTotalSen: docTotal, jeTotalSen: jeTotal, diffSen: jeTotal - docTotal, note: 'journal total differs from document total' });
        apiByDoc.delete(b.invoice_number);
      }
      for (const [docNo, jeTotal] of apiByDoc) {
        drift.push({ docNo, docTotalSen: 0, jeTotalSen: jeTotal, diffSen: jeTotal, note: 'journal active but document not found' });
      }
    }

    const { data: lines, error: linesErr } = await paginateAll<Record<string, unknown>>((from, to) =>
      sb.from('v_gl_entries').select('*').eq('company_id', companyId).eq('account_code', accountCode).order('line_id').range(from, to));
    if (linesErr) return { role, accountCode, error: linesErr.message };
    let bal = 0;
    const foreign: Foreign[] = [];
    /* What LEGITIMATELY moves each control account: the document that books it
       plus everything that settles it. AR moves on invoices AND on customer
       payments (SOPAY/SIPAY, phase 2A), on the deposit invoice a payment
       raises (DI, Dr AR), on the credit note a refund raises against it (CN)
       and on the Customer Refund voucher itself (PV, Dr AR); AP moves on
       purchase invoices AND on the payment vouchers that settle them.
       Anything else on the account is the finding. */
    /* OPENING (Conts, finance phase 1): the opening journal sets every control's balance on the day before the books
       start, so it is native to all four. */
    const family = role === 'AR'
      ? new Set(['SI', 'SI_REVERSAL', 'SOPAY', 'SOPAY_REVERSAL', 'SIPAY', 'SIPAY_REVERSAL',
        'DI', 'DI_REVERSAL', 'CN', 'CN_REVERSAL', 'PV', 'PV_REVERSAL', 'OPENING', 'OPENING_REVERSAL'])
      : role === 'AR_OTHER'
        ? new Set(['ODB', 'ODB_REVERSAL', 'ODR', 'ODR_REVERSAL', 'OPENING', 'OPENING_REVERSAL'])
        /* API = the AP invoice (docs/bugs/0654): it credits 400 or 405 by the
           supplier's code, exactly as a PI does, and its edit re-post writes
           the reversal. Both were read as foreign until this line. */
        : new Set(['PI', 'PI_REVERSAL', 'PV', 'PV_REVERSAL', 'API', 'API_REVERSAL', 'OPENING', 'OPENING_REVERSAL']);
    for (const l of (lines ?? []) as Array<{ je_no: string; source_type: string; debit_sen: number; credit_sen: number }>) {
      bal += Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0);
      if (!family.has(l.source_type)) {
        foreign.push({ jeNo: l.je_no, sourceType: l.source_type, debitSen: Number(l.debit_sen ?? 0), creditSen: Number(l.credit_sen ?? 0) });
      }
    }

    return { role, accountCode, glBalanceSen: bal, driftDocs: drift, foreignLines: foreign, ok: drift.length === 0 && foreign.length === 0 };
  };

  const checks = [
    await runCheck('AR', roles.AR),
    await runCheck('AR_OTHER', roles.AR_OTHER),
    await runCheck('AP', roles.AP),
    await runCheck('AP_OTHER', roles.AP_OTHER),
  ];
  /* Conts (finance phase 1.5): every other customer or supplier control the chart marks SDC / SCC (301-0000,
     302-0000, a supplier's own control) gets a line of its own. */
  {
    const { data: ctl, error: ctlErr } = await sb.from('accounts').select('account_code, special_type')
      .eq('company_id', companyId).in('special_type', ['SDC', 'SCC']).order('account_code');
    if (ctlErr) return c.json({ error: 'load_failed', reason: ctlErr.message }, 500);
    const known = new Set([roles.AR, roles.AR_OTHER, roles.AP, roles.AP_OTHER]);
    for (const a of (ctl ?? []) as Array<{ account_code: string; special_type: string }>) {
      if (known.has(a.account_code)) continue;
      checks.push(await runCheck(a.special_type === 'SDC' ? 'AR' : 'AP', a.account_code, false));
    }
  }

  /* THE THIRD FINDING: money recorded on a document that never reached the
     ledger at all. A booking failure does not fail the operator's save (sales
     must be able to record money whatever accounting is doing), so until now
     the only trace was a server log. Owner, asked whether this page should say
     so: 要. `since` is the derived boundary — see acc/payments.ts — and it is
     returned so the screen can show which period it is speaking about. */
  const unbooked = await unbookedPayments(sb, companyId);

  /* THE FOURTH FINDING: a payment that reached the ledger and then stopped
     agreeing with it. `PATCH /:docNo/payments/:id` updates the row and never
     re-posts, so an edited payment leaves its entry behind — silently. The
     one-day edit window hides this today; Finance is about to be given the
     power to correct old payments (owner + management, 2026-09-10), so the
     divergence has to be visible BEFORE that window opens. Reads only. */
  const drift = await paymentEntryDisagreements(sb, companyId);

  return c.json({
    checks,
    /* neverBooked rides along (docs/bugs/0654: it was computed and then
       dropped here, so the card said "all of them" over 171 unbooked rows). */
    payments: unbooked.ok
      ? {
          since: unbooked.since, rows: unbooked.rows, totalSen: unbooked.totalSen,
          ok: unbooked.rows.length === 0 && (unbooked.neverBooked?.count ?? 0) === 0,
          ...(unbooked.neverBooked ? { neverBooked: unbooked.neverBooked } : {}),
        }
      : { since: null, rows: [], totalSen: 0, ok: false, error: unbooked.reason },
    paymentDrift: drift.ok
      ? { rows: drift.rows, scanned: drift.scanned, ok: drift.rows.length === 0 }
      : { rows: [], scanned: 0, ok: false, error: drift.reason },
  });
};

accounting.get('/control-check', controlCheckHandler);

/* ════════════════════════════════════════════════════════════════════════
   Phase 2A — acquirer master + customer-payment backfill
   ════════════════════════════════════════════════════════════════════════ */

/* GET /acquirers — the §2.13 master: the acquirer the screen names and the
   accounts the ledger books are ONE row. Phase 2B's reconciliation reads the
   决定4 config columns and refuses to auto-confirm an acquirer left NULL. */
accounting.get('/acquirers', async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { data, error } = await sb.from('acc_acquirers').select('*')
    .eq('company_id', co.companyId).order('code');
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ acquirers: data ?? [] });
});

/* POST /backfill/customer-payments — walk SO payment rows that never reached
   the ledger and post them through the gate. Batched (default 200, max 500)
   and idempotent: the engine guard + the acc_je_one_active_source index make
   re-runs converge instead of double-posting. NOT company-scoped on purpose -
   each payment resolves its own SO's company, and the historical debt spans
   both books. Call repeatedly until `remaining` is 0. */
accounting.post('/backfill/customer-payments', async (c) => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to post to the general ledger." }, 403);
  let body: any = {};
  try { body = await c.req.json(); } catch { body = {}; }
  const limit = Math.max(1, Math.min(500, Number(body.limit ?? 200) || 200));
  /* dryRun (docs/bugs/0652): every candidate through the gate's checks, each
     verdict and reason reported, nothing written — the Self-check card's Why?. */
  const dryRun = body.dryRun === true;
  const sb = c.get('supabase');
  const r = await backfillSoPayments(sb, limit, { dryRun });
  if (!r.ok) return c.json({ error: 'backfill_failed', reason: r.reason }, 500);
  return c.json(r);
});

/* GET /daily-bank?date=YYYY-MM-DD — the owner's board (brief 3.6): where the
   money is today and how much can actually move. Live from the ledger, no
   cache (2.3) - so it can never disagree with the trial balance. */
export const dailyBankHandler = async (c: any) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const dateQ = c.req.query('date') ?? todayMyt();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateQ) ? dateQ : todayMyt();
  const sb = c.get('supabase');

  const { data: moneyRaw, error: mErr } = await sb.from('accounts')
    .select('account_code, account_name')
    .eq('company_id', co.companyId).eq('acc_money', true).eq('is_active', true)
    .order('account_code');
  if (mErr) return c.json({ error: 'load_failed', reason: mErr.message }, 500);
  const money = (moneyRaw ?? []) as Array<{ account_code: string; account_name: string }>;

  const { data: acqRaw, error: aErr } = await sb.from('acc_acquirers')
    .select('code, transit_account_code')
    .eq('company_id', co.companyId).eq('is_active', true).order('code');
  if (aErr) return c.json({ error: 'load_failed', reason: aErr.message }, 500);
  /* One transit account may serve several acquirers until 决定4 assigns each
     its own - collapse duplicates so the board does not count a balance twice. */
  const transitByAccount = new Map<string, string>();
  for (const a of (acqRaw ?? []) as Array<{ code: string; transit_account_code: string }>) {
    const existing = transitByAccount.get(a.transit_account_code);
    transitByAccount.set(a.transit_account_code, existing ? `${existing}/${a.code}` : a.code);
  }
  /* The GENERIC clearing account (role TRANSIT_EDC, 326-0000) stays on the
     board once the acquirers have their own accounts (owner 2026-09-07: 我想要
     拆账户): a card payment recorded without a bank still lands there, and
     money the board cannot see is money nobody chases. Named 未标银行 so the
     line reads as what it is, not as a machine. */
  const genericTransit = (await resolveRoles(sb, co.companyId)).TRANSIT_EDC;
  if (!transitByAccount.has(genericTransit)) transitByAccount.set(genericTransit, 'Untagged bank');
  const transitCodes = [...transitByAccount.keys()];
  const { data: transitNamesRaw, error: tErr } = await sb.from('accounts')
    .select('account_code, account_name')
    .eq('company_id', co.companyId).in('account_code', transitCodes.length ? transitCodes : ['—none—']);
  if (tErr) return c.json({ error: 'load_failed', reason: tErr.message }, 500);
  const nameOf = new Map(((transitNamesRaw ?? []) as Array<{ account_code: string; account_name: string }>)
    .map((r) => [r.account_code, r.account_name]));
  const transitAccounts = transitCodes.map((code) => ({
    acquirerCode: transitByAccount.get(code) ?? code,
    account_code: code,
    account_name: nameOf.get(code) ?? code,
  }));

  /* Phase 3: DRAFT vouchers sitting in the approval cycle — money already
     asked for. Submitted on or before the board date, still undecided-or-
     approved (posting clears the pending by flipping status; withdraw/reject
     clear the marks). The error is bound: a failed read must not dress up as
     "nothing pending" on the one board that answers how much can move. */
  const { data: pendingRaw, error: pErr } = await sb.from('payment_vouchers')
    .select('total_sen, exchange_rate')
    /* daily bank 的pending 就是第一层的checked (the owner, 2026-09-02): a
       voucher reserves the board's money once the FIRST yes is on it — a
       merely prepared one is still the preparer's business. */
    .eq('company_id', co.companyId).eq('status', 'DRAFT')
    .not('checked_at', 'is', null)
    .lte('checked_at', `${date}T23:59:59.999`);
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  const pending = (pendingRaw ?? []) as Array<{ total_sen: number; exchange_rate: string | number | null }>;

  const allCodes = [...money.map((m) => m.account_code), ...transitCodes];
  if (allCodes.length === 0) {
    return c.json(computeDailyBank(date, [], [], [], pending));
  }
  const { data: lines, error: lErr } = await paginateAll<Record<string, unknown>>((from, to) =>
    sb.from('v_gl_entries').select('entry_date, je_no, source_type, source_doc_no, account_code, debit_sen, credit_sen, notes, reversed, reversed_by_je')
      .eq('company_id', co.companyId)
      .in('account_code', allCodes)
      .lte('entry_date', date)
      .order('line_id')
      .range(from, to));
  if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);

  /* The board reads the ledger the reconciliation reads: neither side of a
     reversal pair is money that moved (docs/bugs/0923). */
  const counted = (lines ?? []).filter((l) => !isReversalPair(l as { reversed?: boolean | null; reversed_by_je?: string | null }));
  return c.json(computeDailyBank(date, money, transitAccounts, counted as never, pending));
};
accounting.get('/daily-bank', dailyBankHandler);

/* ════════════════════════════════════════════════════════════════════════
   Daily close (cashup, brief 3.5 layer 2)
   ════════════════════════════════════════════════════════════════════════ */

/* GET /daily-close?date= — system takings per bucket (live) merged with any
   saved counts. The system side is recomputed on every read: a count sheet
   must always face today's truth, not the truth at first open. */
accounting.get('/daily-close', async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const dateQ = c.req.query('date') ?? todayMyt();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateQ) ? dateQ : todayMyt();
  const sb = c.get('supabase');

  const takings = await systemTakings(sb, co.companyId, date);
  if (!takings.ok) return c.json({ error: 'load_failed', reason: takings.reason }, 500);

  const { data: savedRaw, error: sErr } = await sb.from('acc_daily_closes')
    .select('bucket, system_sen, counted_sen, diff_sen, status, notes')
    .eq('company_id', co.companyId).eq('close_date', date);
  if (sErr) return c.json({ error: 'load_failed', reason: sErr.message }, 500);
  const saved = new Map(((savedRaw ?? []) as Array<{ bucket: string; system_sen: number; counted_sen: number | null; status: string; notes: string | null }>)
    .map((r) => [r.bucket, r]));

  const bucketKeys = [...new Set(['cash', 'transfer', ...takings.buckets.keys(), ...saved.keys()])];
  const rows = bucketKeys.map((bucket) => {
    const sys = takings.buckets.get(bucket) ?? 0;
    const row = saved.get(bucket);
    const counted = row?.counted_sen ?? null;
    return {
      bucket,
      systemSen: sys,
      countedSen: counted,
      diffSen: counted == null ? null : counted - sys,
      status: row?.status ?? 'DRAFT',
      notes: row?.notes ?? null,
    };
  });
  return c.json({ date, rows });
});

/* PUT /daily-close — save counted amounts (draft). Upsert per bucket. */
accounting.put('/daily-close', async (c) => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to close the day." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const date = String(body.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: 'bad_date' }, 400);
  const entries = Array.isArray(body.buckets) ? body.buckets : [];
  const sb = c.get('supabase');

  const takings = await systemTakings(sb, co.companyId, date);
  if (!takings.ok) return c.json({ error: 'load_failed', reason: takings.reason }, 500);

  for (const e of entries as Array<{ bucket?: string; countedSen?: number | null; notes?: string | null }>) {
    const bucket = String(e.bucket ?? '').trim();
    if (!bucket) continue;
    const counted = e.countedSen == null ? null : Number(e.countedSen);
    if (counted != null && (!Number.isInteger(counted) || counted < 0)) {
      return c.json({ error: 'bad_amount', message: `${bucket}: counted amount must be non-negative integer sen` }, 400);
    }
    const sys = takings.buckets.get(bucket) ?? 0;
    /* Refuse to edit a CONFIRMED bucket - the day is closed; corrections go
       through a manual journal, on the record. */
    const { data: existing, error: exErr } = await sb.from('acc_daily_closes')
      .select('id, status').eq('company_id', co.companyId).eq('close_date', date).eq('bucket', bucket).maybeSingle();
    if (exErr) return c.json({ error: 'load_failed', reason: exErr.message }, 500);
    if (existing && (existing as { status?: string }).status === 'CONFIRMED') {
      return c.json({ error: 'already_confirmed', message: `${bucket} is confirmed for ${date}` }, 409);
    }
    if (existing) {
      const { error } = await sb.from('acc_daily_closes')
        .update({ counted_sen: counted, system_sen: sys, notes: e.notes ?? null, updated_at: new Date().toISOString() })
        .eq('id', (existing as { id: number }).id);
      if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
    } else {
      const { error } = await sb.from('acc_daily_closes')
        .insert({ company_id: co.companyId, close_date: date, bucket, counted_sen: counted, system_sen: sys, notes: e.notes ?? null });
      if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
    }
  }
  return c.json({ ok: true });
});

/* POST /daily-close/confirm — freeze the day: refresh system figures, mark
   every saved bucket CONFIRMED, and post the CASH over/short THAT MOMENT
   (brief 3.5: 对账确认的那一刻就产生分录). Card/transfer differences are
   settlement timing and belong to layer 3 - recorded, never posted here. */
accounting.post('/daily-close/confirm', async (c) => {
  if (!requireGlPost(c)) return c.json({ error: "You don't have permission to close the day." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const date = String(body.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: 'bad_date' }, 400);
  const sb = c.get('supabase');

  const { data: rowsRaw, error: rErr } = await sb.from('acc_daily_closes')
    .select('id, bucket, counted_sen, status')
    .eq('company_id', co.companyId).eq('close_date', date);
  if (rErr) return c.json({ error: 'load_failed', reason: rErr.message }, 500);
  const rows = (rowsRaw ?? []) as Array<{ id: number; bucket: string; counted_sen: number | null; status: string }>;
  if (rows.length === 0) return c.json({ error: 'nothing_to_confirm', message: 'Save the counted amounts first.' }, 400);
  const cashRow = rows.find((r) => r.bucket === 'cash');
  if (cashRow && cashRow.counted_sen == null) {
    return c.json({ error: 'cash_not_counted', message: 'Count the cash drawer before confirming - the whole point of the close.' }, 400);
  }

  const takings = await systemTakings(sb, co.companyId, date);
  if (!takings.ok) return c.json({ error: 'load_failed', reason: takings.reason }, 500);

  const user = c.get('houzsUser') as { name?: string } | undefined;
  let cashPosting: { status: string; jeNo?: string } | null = null;
  for (const row of rows) {
    const sys = takings.buckets.get(row.bucket) ?? 0;
    if (row.bucket === 'cash' && row.counted_sen != null) {
      const diff = row.counted_sen - sys;
      const posted = await postCashOverShort(sb, co.companyId, date, diff);
      if (!posted.ok) return c.json({ error: 'over_short_failed', reason: posted.reason ?? posted.status }, 500);
      cashPosting = { status: posted.status, ...(posted.jeNo ? { jeNo: posted.jeNo } : {}) };
    }
    const { error } = await sb.from('acc_daily_closes')
      .update({
        system_sen: sys,
        status: 'CONFIRMED',
        confirmed_by: user?.name ?? null,
        confirmed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
    if (error) return c.json({ error: 'confirm_failed', reason: error.message }, 500);
  }
  return c.json({ ok: true, confirmed: rows.length, cashPosting });
});
