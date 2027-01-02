import { Suspense } from "react";
import { lazyPage as lazy } from "./conts/pageTiming";
import { BackTrailRecorder } from "./lib/backTrail";
import { Routes, Route, Navigate, useParams, useLocation } from "react-router-dom";
import { CONTS_HOME, CONTS_EXTRAS, isContsHiddenPath } from "./conts/navOnly";
import { Layout } from "./components/Layout";
import { useAuth } from "./auth/AuthContext";
import { ContsLedgerGate } from "./conts/ContsLedgerGate";
import { canUseAssistant } from "./auth/assistantAccess";
import { isSalesStaff, isDirectorUser, isSalesDirectorUser, isSalesNonDirector, canViewFairReport, hasAnyScmPageAccess } from "./auth/salesAccess";
import { capability, capabilitiesUnresolved } from "./auth/capabilities";
import { PageGuard } from "./auth/PageGuard";
import { ROUTE_ALIASES } from "./lib/routeAliases";
import { AliasRedirect } from "./routing/AliasRedirect";
import { Forbidden } from "./pages/Forbidden";
import { GlobalSearchProvider } from "./components/GlobalSearch";
import { NotificationsProvider } from "./hooks/useNotifications";
import { BrowserPushSink } from "./components/BrowserPushSink";
import { AnnouncementBanner } from "./components/AnnouncementBanner";
import { QuickActionsFAB } from "./components/QuickActionsFAB";
import { BackToTopFAB } from "./components/BackToTopFAB";
import { AssistantLauncher } from "./components/AssistantLauncher";
import { AssistantPanel } from "./components/AssistantPanel";
import { AssistantPanelProvider } from "./components/AssistantPanelContext";
import { BreadcrumbsProvider } from "./hooks/useBreadcrumbs";
import { PageSkeleton, RouteCrashBoundary } from "./components/RouteFallback";
// NewVersionBanner is deliberately NOT mounted here — see main.tsx's RootApp.
// App() is the DESKTOP shell; AuthGate renders MobileApp instead of it, so a
// mount in this file reaches no mobile screen at all.
import { IosInstallGuide } from "./components/IosInstallGuide";
import { AndroidInstallGuide } from "./components/AndroidInstallGuide";
import { LazySlot } from "./components/LazySlot";
import { useToday } from "./lib/useToday";

/* LAZY, and it costs nothing: this is a modal nobody sees until after the
   digest request answers, so it has no business in the chunk that has to arrive
   before the first paint. Eager, it put initial JS at 168.0 KB against a 167.0 KB
   ceiling and failed frontend-build.

   A LazySlot, never a bare Suspense element — lazySlotAudit.test.ts gates the
   class, and MobileCrashBoundary.test.tsx forbids a bare one in the mobile
   shell by name (it reads the file as text, so even naming the tag here would
   trip it). The resetKey is CONSTANT, for the reason AuthGate's mobile shell gives
   for its own: there is no navigation above a global reminder to clear a crash
   with, so keying on anything would be theatre. What the boundary buys here is
   containment — a failed chunk takes the reminder, not the whole app. */
const PendingTasksReminder = lazy(() =>
  import("./components/PendingTasksReminder").then((m) => ({ default: m.PendingTasksReminder })));

// Route-level code splitting: every page becomes its own chunk, fetched on
// first visit, so the initial bundle carries only the shell. The .then()
// indirection adapts our named exports to React.lazy's default-export shape
// without touching the page files. Multi-page modules (ServiceCases, Projects)
// share one chunk.
const ServiceCases = lazy(() => import("./pages/ServiceCases").then((m) => ({ default: m.ServiceCases })));
const ServiceCaseDetail = lazy(() => import("./pages/ServiceCases").then((m) => ({ default: m.ServiceCaseDetail })));
const MyCases = lazy(() => import("./pages/MyCases").then((m) => ({ default: m.MyCases })));
const MyCaseDetail = lazy(() => import("./pages/MyCases").then((m) => ({ default: m.MyCaseDetail })));
const Projects = lazy(() => import("./pages/Projects").then((m) => ({ default: m.Projects })));
const ProjectDetail = lazy(() => import("./pages/Projects").then((m) => ({ default: m.ProjectDetail })));
const RenovationBetaHome = lazy(() => import("./pages/renovation-beta/RenovationBetaHome").then((m) => ({ default: m.RenovationBetaHome })));
const RenovationBetaCalendar = lazy(() => import("./pages/renovation-beta/RenovationBetaCalendar").then((m) => ({ default: m.RenovationBetaCalendar })));
const RenovationBetaDefectQueue = lazy(() => import("./pages/renovation-beta/RenovationBetaDefectQueue").then((m) => ({ default: m.RenovationBetaDefectQueue })));
const RenovationBetaSiteTasks = lazy(() => import("./pages/renovation-beta/RenovationBetaSiteTasks").then((m) => ({ default: m.RenovationBetaSiteTasks })));
const RenovationBetaHandoverTemplates = lazy(() => import("./pages/renovation-beta/RenovationBetaHandoverTemplates").then((m) => ({ default: m.RenovationBetaHandoverTemplates })));
const RenovationBetaWorkspace = lazy(() => import("./pages/renovation-beta/RenovationBetaWorkspace").then((m) => ({ default: m.RenovationBetaWorkspace })));
const FairReportFill = lazy(() => import("./pages/FairReportFill").then((m) => ({ default: m.FairReportFill })));
const ScheduleReconcile = lazy(() => import("./pages/ScheduleReconcile").then((m) => ({ default: m.ScheduleReconcile })));
const SetupInvoiceFill = lazy(() => import("./pages/SetupInvoiceFill").then((m) => ({ default: m.SetupInvoiceFill })));
// Sales Entries — rep-entered sales log + Director approval queue.
// Restored to the menu 2026-07-06 (stripped in the core-slim pass).
const Sales = lazy(() => import("./pages/Sales").then((m) => ({ default: m.Sales })));
const Profile = lazy(() => import("./pages/Profile").then((m) => ({ default: m.Profile })));
const Notifications = lazy(() => import("./pages/Notifications").then((m) => ({ default: m.Notifications })));
const Announcements = lazy(() => import("./pages/Announcements").then((m) => ({ default: m.Announcements })));
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
const Team = lazy(() => import("./pages/Team").then((m) => ({ default: m.Team })));
const AuditTrail = lazy(() => import("./pages/AuditTrail").then((m) => ({ default: m.AuditTrail })));
const SystemHealthMoved = lazy(() => import("./pages/SystemHealthMoved").then((m) => ({ default: m.SystemHealthMoved })));
const AutoCountSync = lazy(() => import("./pages/AutoCountSync").then((m) => ({ default: m.AutoCountSync })));
const VenturePortalFeed = lazy(() => import("./pages/VenturePortalFeed").then((m) => ({ default: m.VenturePortalFeed })));
const ChangeLog = lazy(() => import("./pages/ChangeLog").then((m) => ({ default: m.ChangeLog })));
const FleetHealth = lazy(() => import("./pages/FleetHealth").then((m) => ({ default: m.FleetHealth })));
const LorryRecord = lazy(() => import("./pages/LorryRecord").then((m) => ({ default: m.LorryRecord })));
const Agents = lazy(() => import("./pages/Agents").then((m) => ({ default: m.Agents })));
const Assistant = lazy(() => import("./pages/Assistant").then((m) => ({ default: m.Assistant })));
// Conts: approve the AI Connector's high-risk changes, the proposer only (backend src/conts/mcp/write-conts/approvals-route.ts).
const AiActions = lazy(() => import("./pages/AiActions").then((m) => ({ default: m.AiActions })));
// Mail Center — in-ERP shared inbox (ported from Hookka). Inbox + thread detail;
// Compose is a modal opened from the inbox (no standalone route).
const MailInbox = lazy(() => import("./pages/MailCenter/Inbox").then((m) => ({ default: m.MailInbox })));
const MailThread = lazy(() => import("./pages/MailCenter/Thread").then((m) => ({ default: m.MailThread })));
// Ported 2990's SCM (furniture supply chain) — owner-gated under /scm/*.
// These are the VENDORED (wholesale-copied) 2990 pages, now the canonical /scm/*
// surface. The native pages/scm/* set was retired in the cutover.
const ScmSuppliers = lazy(() => import("./pages/scm/SuppliersRoute"));
// Each list/detail page is a NAMED export wrapped at the route in <Scm2990Shell>
// (the Notify/Confirm/dialog-service providers).
const Scm2990Shell = lazy(() => import("./pages/scm/Scm2990Shell"));
const ScmSkuComposition = lazy(() => import("./pages/scm/SkuCompositionPage").then((page) => ({ default: page.SkuCompositionPage })));
const ScmProductionOrders = lazy(() => import("./pages/scm/ProductionOrdersList").then((page) => ({ default: page.ProductionOrdersList })));
const ScmProductionOrderNew = lazy(() => import("./pages/scm/ProductionOrderNew").then((page) => ({ default: page.ProductionOrderNew })));
const ScmProductionOrderFromSo = lazy(() => import("./pages/scm/ProductionOrderFromSo").then((page) => ({ default: page.ProductionOrderFromSo })));
const ScmProductionOrderDetail = lazy(() => import("./pages/scm/ProductionOrderDetail").then((page) => ({ default: page.ProductionOrderDetail })));
const ScmPurchaseOrders = lazy(() => import("./pages/scm/PurchaseOrdersList").then((page) => ({ default: page.PurchaseOrdersList })));
const ScmPurchaseOrderNew = lazy(() => import("./pages/scm/PurchaseOrderNew").then((page) => ({ default: page.PurchaseOrderNew })));
const ScmPurchaseOrderFromSo = lazy(() => import("./pages/scm/PurchaseOrderFromSo").then((page) => ({ default: page.PurchaseOrderFromSo })));
const ScmPurchaseOrderFromProduction = lazy(() => import("./pages/scm/PurchaseOrderFromProduction").then((page) => ({ default: page.PurchaseOrderFromProduction })));
const ScmPurchaseOrderDetail = lazy(() => import("./pages/scm/PurchaseOrderDetail").then((page) => ({ default: page.PurchaseOrderDetail })));
// TEMP — vendored 2990's MRP + read/list pages (wave 2), parallel to native.
const ScmMrp = lazy(() => import("./pages/scm/Mrp").then((page) => ({ default: page.Mrp })));
const ScmHinlimStock = lazy(() => import("./pages/scm/HinlimStock").then((pageModule) => ({ default: pageModule.HinlimStock })));
const ScmAccounting = lazy(() => import("./pages/scm/Accounting").then((page) => ({ default: page.Accounting })));
const ScmDailyBank = lazy(() => import("./pages/scm/DailyBank").then((page) => ({ default: page.DailyBank })));
const ScmMerchantRecon = lazy(() => import("./pages/scm/MerchantRecon").then((page) => ({ default: page.MerchantRecon })));
const ScmBankRecon = lazy(() => import("./pages/scm/BankRecon").then((page) => ({ default: page.BankRecon })));
const ScmSettlementSetup = lazy(() => import("./pages/scm/SettlementSetup").then((page) => ({ default: page.SettlementSetup })));
const ScmOutstanding = lazy(() => import("./pages/scm/Outstanding").then((page) => ({ default: page.Outstanding })));
const ScmUnbilledDeliveries = lazy(() => import("./pages/scm/UnbilledDeliveries").then((page) => ({ default: page.UnbilledDeliveries })));
const ScmFabricTracking = lazy(() => import("./pages/scm/FabricTracking").then((page) => ({ default: page.FabricTracking })));
const ScmWarehouses = lazy(() => import("./pages/scm/Warehouses").then((page) => ({ default: page.Warehouses })));
const ScmWarehouseRacks = lazy(() => import("./pages/scm/WarehouseRacks").then((page) => ({ default: page.WarehouseRacks })));
const ScmCurrencies = lazy(() => import("./pages/scm/Currencies").then((page) => ({ default: page.Currencies })));
const ScmProducts = lazy(() => import("./pages/scm/Products").then((page) => ({ default: page.Products })));
const ScmProductModels = lazy(() => import("./pages/scm/ProductModels").then((page) => ({ default: page.ProductModels })));
const ScmProductModelDetail = lazy(() => import("./pages/scm/ProductModelDetail").then((page) => ({ default: page.ProductModelDetail })));
const ScmGoodsReceived = lazy(() => import("./pages/scm/GoodsReceivedList").then((page) => ({ default: page.GoodsReceivedList })));
const ScmGrnNew = lazy(() => import("./pages/scm/GrnNew").then((page) => ({ default: page.GrnNew })));
const ScmGrnFromPo = lazy(() => import("./pages/scm/GrnFromPo").then((page) => ({ default: page.GrnFromPo })));
const ScmGoodsReceivedDetail = lazy(() => import("./pages/scm/GoodsReceivedDetail").then((page) => ({ default: page.GoodsReceivedDetail })));
const ScmPurchaseInvoices = lazy(() => import("./pages/scm/PurchaseInvoicesList").then((page) => ({ default: page.PurchaseInvoicesList })));
const ScmPurchaseInvoiceNew = lazy(() => import("./pages/scm/PurchaseInvoiceNew").then((page) => ({ default: page.PurchaseInvoiceNew })));
const ScmPurchaseInvoiceFromGrn = lazy(() => import("./pages/scm/PurchaseInvoiceFromGrn").then((page) => ({ default: page.PurchaseInvoiceFromGrn })));
const ScmPurchaseInvoiceDetail = lazy(() => import("./pages/scm/PurchaseInvoiceDetail").then((page) => ({ default: page.PurchaseInvoiceDetail })));
const ScmPaymentVouchers = lazy(() => import("./pages/scm/PaymentVouchers").then((page) => ({ default: page.PaymentVouchers })));
const ScmPaymentListing = lazy(() => import("./pages/scm/PaymentListing").then((page) => ({ default: page.PaymentListing })));
const ScmUnmatchedPayments = lazy(() => import("./pages/scm/UnmatchedPayments").then((page) => ({ default: page.UnmatchedPayments })));
const ScmPaymentVoucherNew = lazy(() => import("./pages/scm/PaymentVoucherNew").then((page) => ({ default: page.PaymentVoucherNew })));
const ScmPaymentVoucherScan = lazy(() => import("./pages/scm/PaymentVoucherScan").then((page) => ({ default: page.PaymentVoucherScan })));
const ScmChartOfAccounts = lazy(() => import("./pages/scm/ChartOfAccounts").then((page) => ({ default: page.ChartOfAccounts })));
// Conts: the ledger's own settings — the day the books start, the fiscal year end (finance phase 1).
const ContsPartyLedger = lazy(() => import("./conts/PartyLedger").then((m) => ({ default: m.PartyLedger })));
const ContsLimitRequests = lazy(() => import("./conts/LimitRequests").then((m) => ({ default: m.LimitRequests })));
const ContsPaymentRequests = lazy(() => import("./conts/PaymentRequests").then((m) => ({ default: m.PaymentRequests })));
const ContsPaymentRequestDetail = lazy(() => import("./conts/PaymentRequests").then((m) => ({ default: m.PaymentRequestDetail })));
const ContsStaffBanks = lazy(() => import("./conts/StaffBanks").then((m) => ({ default: m.StaffBanks })));
const ContsStaffEmails = lazy(() => import("./conts/StaffEmails").then((m) => ({ default: m.StaffEmails })));
const ContsPettyCash = lazy(() => import("./conts/PettyCash").then((m) => ({ default: m.PettyCash })));
const ContsPettyCashFloat = lazy(() => import("./conts/PettyCashFloat").then((m) => ({ default: m.PettyCashFloat })));
const ContsDebtors = lazy(() => import("./conts/Debtors").then((m) => ({ default: m.Debtors })));
const ContsLedgerSetup = lazy(() => import("./conts/LedgerSetup").then((m) => ({ default: m.LedgerSetup })));
const ContsEInvoice = lazy(() => import("./conts/EInvoice").then((m) => ({ default: m.EInvoice })));
const ContsFinanceHome = lazy(() => import("./conts/FinanceTodo").then((m) => ({ default: m.FinanceHome })));
const ContsFinanceMenu = lazy(() => import("./conts/FinanceTodo").then((m) => ({ default: m.FinanceMenu })));
const ContsFinanceTodoRules = lazy(() => import("./conts/FinanceTodoRules").then((m) => ({ default: m.FinanceTodoRulesPage })));
const ContsRenoProjects = lazy(() => import("./conts/RenoProjects").then((m) => ({ default: m.RenoProjects })));
const ContsCommission = lazy(() => import("./conts/Commission").then((m) => ({ default: m.ContsCommission })));
const ContsRentalUnitCosts = lazy(() => import("./conts/RentalUnitCosts").then((m) => ({ default: m.RentalUnitCosts })));
const ContsDepartmentSpend = lazy(() => import("./conts/DepartmentSpend").then((m) => ({ default: m.DepartmentSpend })));
const ContsProfitAndLoss = lazy(() => import("./conts/ProfitAndLoss").then((m) => ({ default: m.ProfitAndLoss })));
const ContsReceiptsAndPayments = lazy(() => import("./conts/ReceiptsAndPayments").then((m) => ({ default: m.ReceiptsAndPayments })));
const ContsMaintenanceSpend = lazy(() => import("./conts/MaintenanceSpend").then((m) => ({ default: m.MaintenanceSpend })));
const ContsAiUsage = lazy(() => import("./conts/AiUsage").then((m) => ({ default: m.AiUsage })));
const ScmOtherDebtors = lazy(() => import("./pages/scm/OtherDebtors").then((page) => ({ default: page.OtherDebtors })));
const ScmReceipts = lazy(() => import("./pages/scm/Receipts").then((page) => ({ default: page.Receipts })));
const ScmOfficialReceipts = lazy(() => import("./pages/scm/OfficialReceipts").then((page) => ({ default: page.OfficialReceipts })));
const ScmApInvoices = lazy(() => import("./pages/scm/ApInvoices").then((page) => ({ default: page.ApInvoices })));
const ScmDuplicateSupplierBills = lazy(() => import("./pages/scm/DuplicateSupplierBills").then((page) => ({ default: page.DuplicateSupplierBills })));
const ScmCreditNotes = lazy(() => import("./pages/scm/CreditNotes").then((page) => ({ default: page.CreditNotes })));
const ScmDepositInvoices = lazy(() => import("./pages/scm/DepositInvoices").then((page) => ({ default: page.DepositInvoices })));
const ScmForecastPnl = lazy(() => import("./pages/scm/ForecastPnl").then((page) => ({ default: page.ForecastPnl })));
const ScmFinanceDashboard = lazy(() => import("./pages/scm/FinanceDashboard").then((page) => ({ default: page.FinanceDashboard })));
const ScmPaymentVoucherDetail = lazy(() => import("./pages/scm/PaymentVoucherDetail").then((page) => ({ default: page.PaymentVoucherDetail })));
const ScmStockAdjustments = lazy(() => import("./pages/scm/StockAdjustments").then((page) => ({ default: page.StockAdjustments })));
const ScmStockAdjustmentNew = lazy(() => import("./pages/scm/StockAdjustmentNew").then((page) => ({ default: page.StockAdjustmentNew })));
const ScmStockAdjustmentEdit = lazy(() => import("./pages/scm/StockAdjustmentNew").then((page) => ({ default: page.StockAdjustmentEdit })));
const ScmStockAdjustmentDetail = lazy(() => import("./pages/scm/StockAdjustmentDetail").then((page) => ({ default: page.StockAdjustmentDetail })));
const ScmStockTransfers = lazy(() => import("./pages/scm/StockTransfersList").then((page) => ({ default: page.StockTransfersList })));
const ScmStockTransferNew = lazy(() => import("./pages/scm/StockTransferNew").then((page) => ({ default: page.StockTransferNew })));
const ScmStockTransferDetail = lazy(() => import("./pages/scm/StockTransferDetail").then((page) => ({ default: page.StockTransferDetail })));
const ScmStockTakes = lazy(() => import("./pages/scm/StockTakesList").then((page) => ({ default: page.StockTakesList })));
const ScmStockTakeNew = lazy(() => import("./pages/scm/StockTakeNew").then((page) => ({ default: page.StockTakeNew })));
const ScmStockTakeDetail = lazy(() => import("./pages/scm/StockTakeDetail").then((page) => ({ default: page.StockTakeDetail })));
// HR / Commission — the payroll surface over /api/scm/hr.
const ScmHrCommission = lazy(() => import("./pages/scm/HrCommission").then((page) => ({ default: page.HrCommission })));
const ScmHrSettings = lazy(() => import("./pages/scm/HrSettings").then((page) => ({ default: page.HrSettings })));
// TEMP — vendored 2990's PR / Inventory / Stock Card / Supplier Detail / Drivers
// pages (this wave), parallel to the native /scm/* routes below.
const ScmPurchaseReturns = lazy(() => import("./pages/scm/PurchaseReturnsList").then((page) => ({ default: page.PurchaseReturnsList })));
const ScmPurchaseReturnNew = lazy(() => import("./pages/scm/PurchaseReturnNew").then((page) => ({ default: page.PurchaseReturnNew })));
const ScmPurchaseReturnDetail = lazy(() => import("./pages/scm/PurchaseReturnDetail").then((page) => ({ default: page.PurchaseReturnDetail })));
const ScmInventory = lazy(() => import("./pages/scm/Inventory").then((page) => ({ default: page.Inventory })));
const ScmStockCard = lazy(() => import("./pages/scm/StockCard").then((page) => ({ default: page.StockCard })));
const ScmSupplierDetail = lazy(() => import("./pages/scm/SupplierDetail").then((page) => ({ default: page.SupplierDetail })));
// Delivery Planning + TMS (Stage 3 — ported 2026-06-28 from 2990).
const ScmDeliveryPlanning = lazy(() => import("./pages/scm/DeliveryPlanning").then((page) => ({ default: page.DeliveryPlanning })));
const ScmDpOrders = lazy(() => import("./pages/scm/DpOrders").then((page) => ({ default: page.DpOrders })));
const ScmTrips = lazy(() => import("./pages/scm/Trips").then((page) => ({ default: page.Trips })));
const ScmDeliveryPlanningRegions = lazy(() => import("./pages/scm/DeliveryPlanningRegions").then((page) => ({ default: page.DeliveryPlanningRegions })));
const ScmDeliveryResidenceRules = lazy(() => import("./pages/scm/DeliveryResidenceRules").then((page) => ({ default: page.DeliveryResidenceRules })));
// Fleet Module A1 — postcode->zone map admin + auto-propose delivery-date + lock.
const ScmDeliveryZones = lazy(() => import("./pages/scm/DeliveryZones").then((page) => ({ default: page.DeliveryZones })));
// Fleet Module C — delivery rate-card config + cost calculator + 3PL reconciliation.
const ScmDeliveryRateCards = lazy(() => import("./pages/scm/DeliveryRateCards").then((page) => ({ default: page.DeliveryRateCards })));
const ScmAutoSchedule = lazy(() => import("./pages/scm/AutoSchedule").then((page) => ({ default: page.AutoSchedule })));
const ScmDriverLeave = lazy(() => import("./pages/scm/DriverLeave").then((page) => ({ default: page.DriverLeave })));
const ScmThreePLCompanies = lazy(() => import("./pages/scm/ThreePLCompanies").then((page) => ({ default: page.ThreePLCompanies })));
const ScmFleet = lazy(() => import("./pages/scm/Fleet").then((page) => ({ default: page.Fleet })));
const ScmDeliveryMaintenance = lazy(() => import("./pages/scm/DeliveryMaintenance").then((page) => ({ default: page.DeliveryMaintenance })));
const ScmLorryCapacity = lazy(() => import("./pages/scm/LorryCapacity").then((page) => ({ default: page.LorryCapacity })));
// Fleet Module A4 — day-view map + printable driver run-sheet (read/render over trips).
const ScmFleetDay = lazy(() => import("./pages/scm/FleetDay").then((page) => ({ default: page.FleetDay })));
const ScmFleetRunSheet = lazy(() => import("./pages/scm/FleetRunSheet").then((page) => ({ default: page.FleetRunSheet })));
// Sales Order READ side (vendored 2990 list + detail + maintenance). New-SO
// configurator + SoFromProducts come in a later wave. NOTE: 2990 uses :docNo
// (not :id) for SO detail, and the literal /maintenance route MUST precede
// /:docNo so 'maintenance' isn't read as a doc number.
// Overview — Workspace home (P1 task-first dashboard).
const Overview = lazy(() => import("./pages/Overview").then((m) => ({ default: m.Overview })));
// Supply Chain Hub — section landing page (flattens the 3-level SCM nesting).
const ScmHub = lazy(() => import("./pages/ScmHub").then((m) => ({ default: m.ScmHub })));
const ScmSubgroupHub = lazy(() => import("./pages/ScmSubgroupHub").then((m) => ({ default: m.ScmSubgroupHub })));
const ScmSalesOrders = lazy(() => import("./pages/scm/MfgSalesOrdersList").then((page) => ({ default: page.MfgSalesOrdersList })));
const ScmSalesOrderMaintenance = lazy(() => import("./pages/scm/SalesOrderMaintenance").then((page) => ({ default: page.SalesOrderMaintenance })));
const RenoQuotationDetail = lazy(() => import("./pages/scm/RenovationQuotationDetail").then((page) => ({ default: page.RenovationQuotationDetail })));
const ScmSalesOrderNew = lazy(() => import("./pages/scm/SalesOrderNew").then((page) => ({ default: page.SalesOrderNew })));
const ScmSalesOrderNewGuided = lazy(() => import("./pages/scm/SalesOrderNewGuided").then((page) => ({ default: page.SalesOrderNewGuided })));
const ScmSalesOrderNewFromProducts = lazy(() => import("./pages/scm/SalesOrderNewFromProducts").then((page) => ({ default: page.SalesOrderNewFromProducts })));
const ScmCategories = lazy(() => import("./pages/scm/Categories").then((page) => ({ default: page.Categories })));
const ScmSoFromProducts = lazy(() => import("./pages/scm/SoFromProducts").then((page) => ({ default: page.SoFromProducts })));
const ScmSalesOrderDetail = lazy(() => import("./pages/scm/SalesOrderDetail").then((page) => ({ default: page.SalesOrderDetail })));
const ScmDocumentFilesImport = lazy(() => import("./pages/scm/DocumentFilesImport").then((page) => ({ default: page.DocumentFilesImport })));
// Renovation sales documents (Conts, 2026-10-09): quotations, package templates, the contract, VOs, terms.
const RenoQuotationsList = lazy(() => import("./pages/renovation/QuotationsList").then((m) => ({ default: m.QuotationsList })));
const RenoQuotationTemplates = lazy(() => import("./pages/renovation/QuotationTemplates").then((m) => ({ default: m.QuotationTemplates })));
const RenoOldTemplateAddress = lazy(() => import("./pages/renovation/QuotationTemplates").then((m) => ({ default: m.OldTemplateAddress })));
const RenoPackages = lazy(() => import("./pages/renovation/RenovationPackages").then((m) => ({ default: m.RenovationPackages })));
const RenoPackageSetup = lazy(() => import("./pages/renovation/RenovationPackageSetup").then((m) => ({ default: m.RenovationPackageSetup })));
const RenoPackageEditor = lazy(() => import("./pages/renovation/RenovationPackageEditor").then((m) => ({ default: m.RenovationPackageEditor })));
const RenoVariationOrderEditor = lazy(() => import("./pages/renovation/VariationOrderEditor").then((m) => ({ default: m.VariationOrderEditor })));
const RenoSettings = lazy(() => import("./pages/renovation/RenovationSettings").then((m) => ({ default: m.RenovationSettings })));
const ScmAmendments = lazy(() => import("./pages/scm/Amendments").then((page) => ({ default: page.Amendments })));
const ScmAmendmentDetail = lazy(() => import("./pages/scm/AmendmentDetail").then((page) => ({ default: page.AmendmentDetail })));
const ScmPoAmendments = lazy(() => import("./pages/scm/PoAmendments").then((page) => ({ default: page.PoAmendments })));
const ScmCancelRequests = lazy(() => import("./pages/scm/CancelRequests").then((page) => ({ default: page.CancelRequests })));
const ScmFairPending = lazy(() => import("./pages/scm/FairPending").then((page) => ({ default: page.FairPending })));
const ScmPoAmendmentDetail = lazy(() => import("./pages/scm/PoAmendmentDetail").then((page) => ({ default: page.PoAmendmentDetail })));
const ScmSoDetailListing = lazy(() => import("./pages/scm/SalesOrderDetailListing").then((page) => ({ default: page.SalesOrderDetailListing })));
const ScmDoDetailListing = lazy(() => import("./pages/scm/DeliveryOrderDetailListing").then((page) => ({ default: page.DeliveryOrderDetailListing })));
const ScmSiDetailListing = lazy(() => import("./pages/scm/SalesInvoiceDetailListing").then((page) => ({ default: page.SalesInvoiceDetailListing })));
const ScmDrDetailListing = lazy(() => import("./pages/scm/DeliveryReturnDetailListing").then((page) => ({ default: page.DeliveryReturnDetailListing })));
const FairReport = lazy(() => import("./pages/scm/FairReport").then((page) => ({ default: page.FairReport })));
const ScmDeliveryOrders = lazy(() => import("./pages/scm/MfgDeliveryOrdersList").then((page) => ({ default: page.MfgDeliveryOrdersList })));
const ScmDeliveryOrderNew = lazy(() => import("./pages/scm/DeliveryOrderNew").then((page) => ({ default: page.DeliveryOrderNew })));
const ScmDeliveryOrderFromSo = lazy(() => import("./pages/scm/DeliveryOrderFromSo").then((page) => ({ default: page.DeliveryOrderFromSo })));
const ScmDeliveryOrderDetail = lazy(() => import("./pages/scm/DeliveryOrderDetail").then((page) => ({ default: page.DeliveryOrderDetail })));
const ScmDoLoadScan = lazy(() => import("./pages/scm/DoLoadScan").then((page) => ({ default: page.DoLoadScan })));
const ScmLoadingList = lazy(() => import("./pages/scm/LoadingList").then((page) => ({ default: page.LoadingList })));
const ScmSalesInvoices = lazy(() => import("./pages/scm/SalesInvoicesList").then((page) => ({ default: page.SalesInvoicesList })));
const ScmSalesInvoiceNew = lazy(() => import("./pages/scm/SalesInvoiceNew").then((page) => ({ default: page.SalesInvoiceNew })));
const ScmSalesInvoiceFromDo = lazy(() => import("./pages/scm/SalesInvoiceFromDo").then((page) => ({ default: page.SalesInvoiceFromDo })));
const ScmSalesInvoiceDetail = lazy(() => import("./pages/scm/SalesInvoiceDetail").then((page) => ({ default: page.SalesInvoiceDetail })));
const ScmDeliveryReturns = lazy(() => import("./pages/scm/DeliveryReturnsList").then((page) => ({ default: page.DeliveryReturnsList })));
const ScmDeliveryReturnNew = lazy(() => import("./pages/scm/DeliveryReturnNew").then((page) => ({ default: page.DeliveryReturnNew })));
const ScmDeliveryReturnFromDo = lazy(() => import("./pages/scm/DeliveryReturnFromDo").then((page) => ({ default: page.DeliveryReturnFromDo })));
const ScmDeliveryReturnDetail = lazy(() => import("./pages/scm/DeliveryReturnDetail").then((detailPage) => ({ default: detailPage.DeliveryReturnDetail })));
const ScmConsignmentOrders = lazy(() => import("./pages/scm/ConsignmentOrders").then((page) => ({ default: page.ConsignmentOrders })));
const ScmConsignmentOrderNew = lazy(() => import("./pages/scm/ConsignmentOrderNew").then((page) => ({ default: page.ConsignmentOrderNew })));
const ScmConsignmentOrderDetail = lazy(() => import("./pages/scm/ConsignmentOrderDetail").then((page) => ({ default: page.ConsignmentOrderDetail })));
const ScmConsignmentNotes = lazy(() => import("./pages/scm/ConsignmentNotes").then((page) => ({ default: page.ConsignmentNotes })));
const ScmConsignmentNoteNew = lazy(() => import("./pages/scm/ConsignmentNoteNew").then((page) => ({ default: page.ConsignmentNoteNew })));
const ScmConsignmentNoteFromOrder = lazy(() => import("./pages/scm/ConsignmentNoteFromOrder").then((page) => ({ default: page.ConsignmentNoteFromOrder })));
const ScmConsignmentNoteDetail = lazy(() => import("./pages/scm/ConsignmentNoteDetail").then((page) => ({ default: page.ConsignmentNoteDetail })));
const ScmConsignmentReturns = lazy(() => import("./pages/scm/ConsignmentReturns").then((page) => ({ default: page.ConsignmentReturns })));
const ScmConsignmentReturnNew = lazy(() => import("./pages/scm/ConsignmentReturnNew").then((page) => ({ default: page.ConsignmentReturnNew })));
const ScmConsignmentReturnFromNote = lazy(() => import("./pages/scm/ConsignmentReturnFromNote").then((page) => ({ default: page.ConsignmentReturnFromNote })));
const ScmConsignmentReturnDetail = lazy(() => import("./pages/scm/ConsignmentReturnDetail").then((page) => ({ default: page.ConsignmentReturnDetail })));
const ScmPurchaseConsignmentOrders = lazy(() => import("./pages/scm/PurchaseConsignmentOrders").then((page) => ({ default: page.PurchaseConsignmentOrders })));
const ScmPurchaseConsignmentOrderNew = lazy(() => import("./pages/scm/PurchaseConsignmentOrderNew").then((page) => ({ default: page.PurchaseConsignmentOrderNew })));
const ScmPurchaseConsignmentOrderDetail = lazy(() => import("./pages/scm/PurchaseConsignmentOrderDetail").then((page) => ({ default: page.PurchaseConsignmentOrderDetail })));
const ScmPurchaseConsignmentReceives = lazy(() => import("./pages/scm/PurchaseConsignmentReceives").then((page) => ({ default: page.PurchaseConsignmentReceives })));
const ScmPurchaseConsignmentReceiveNew = lazy(() => import("./pages/scm/PurchaseConsignmentReceiveNew").then((page) => ({ default: page.PurchaseConsignmentReceiveNew })));
const ScmPurchaseConsignmentReceiveFromOrder = lazy(() => import("./pages/scm/PurchaseConsignmentReceiveFromOrder").then((page) => ({ default: page.PurchaseConsignmentReceiveFromOrder })));
const ScmPurchaseConsignmentReceiveDetail = lazy(() => import("./pages/scm/PurchaseConsignmentReceiveDetail").then((page) => ({ default: page.PurchaseConsignmentReceiveDetail })));
const ScmPurchaseConsignmentReturns = lazy(() => import("./pages/scm/PurchaseConsignmentReturns").then((page) => ({ default: page.PurchaseConsignmentReturns })));
const ScmPurchaseConsignmentReturnNew = lazy(() => import("./pages/scm/PurchaseConsignmentReturnNew").then((page) => ({ default: page.PurchaseConsignmentReturnNew })));
const ScmPurchaseConsignmentReturnFromReceive = lazy(() => import("./pages/scm/PurchaseConsignmentReturnFromReceive").then((page) => ({ default: page.PurchaseConsignmentReturnFromReceive })));
const ScmPurchaseConsignmentReturnDetail = lazy(() => import("./pages/scm/PurchaseConsignmentReturnDetail").then((page) => ({ default: page.PurchaseConsignmentReturnDetail })));

/**
 * Wraps a route element in a permission check. Failures render the
 * <Forbidden> page inline (URL preserved) so the user understands why
 * they were blocked — see frontend/src/pages/Forbidden.tsx.
 */
/* Field crew get no Assistant at all (owner 2026-07-18: operation EXCEPT
   driver / helper / storekeeper). The route does not MOUNT for them — per the
   house rule that a gated feature is absent, not merely hidden. The backend 403s
   the endpoint independently; this is the UI half, not the control. */
function AssistantGuard({ children }: { children: React.ReactElement }) {
  const { user } = useAuth();
  if (!canUseAssistant(user)) return <Navigate to="/" replace />;
  return children;
}

/* /assr/:id — the EDITABLE board case detail (stage change, field edits, add
   item, archive, close). A non-director Sales rep is redirected to the
   read-only /my-cases/:id view instead: they may raise cases but not edit
   existing ones (owner 2026-07-23). The whole edit surface lives on this detail
   page, so redirecting it is the complete block — the board LIST stays reachable
   (that's their create path) but carries no inline edit. Ops + Sales Directors
   fall through to the editable detail unchanged. */
function SalesRepCaseDetailRoute() {
  const { user } = useAuth();
  const { id } = useParams();
  if (isSalesNonDirector(user) && id) {
    return <Navigate to={`/my-cases/${id}`} replace />;
  }
  return (
    <PageGuard page="service_cases" allowSales>
      <ServiceCaseDetail />
    </PageGuard>
  );
}

function Guard({
  perm,
  anyPerm,
  anyAccess,
  allowSalesDirector = false,
  children,
}: {
  perm?: string;
  anyPerm?: string[];
  /** ADDITIVE page-access OR-gate. When present, the route also passes if
   *  ANY listed page-access key resolves to !== 'none'. Combined with `perm`
   *  / `anyPerm` via OR — used by the SCM routes so a per-position SCM grant
   *  unlocks its area WITHOUT removing the existing `scm.access` / `*` path. */
  anyAccess?: string[];
  /** ADDITIVE code-keyed admittance: a Sales Director (auth/salesAccess.
   *  isSalesDirectorUser) passes even without the flat permission — their
   *  POSITION carries no permission-matrix backfill, so a code-keyed door is the
   *  only one they have. Mirrors PageGuard's allowSalesDirector, which is where
   *  the live users are (/team). /announcements was the last <Guard> caller and
   *  dropped its gate entirely on 2026-07-21 (readable by every active user), so
   *  this prop is currently unused HERE; kept because it is the established
   *  spelling of "admit the Sales Director too" and the next route that needs it
   *  must not invent a second one. */
  allowSalesDirector?: boolean;
  children: React.ReactNode;
}) {
  const { can, pageAccess, user } = useAuth();
  // OR across all provided gates — pass if ANY is satisfied. (Previously each
  // gate could only DENY; with anyAccess the gates are alternatives, so a
  // grant on any one is sufficient.)
  const permOk = perm ? can(perm) : false;
  const anyPermOk = anyPerm ? anyPerm.some((p) => can(p)) : false;
  const anyAccessOk = anyAccess
    ? anyAccess.some((k) => pageAccess(k) !== "none")
    : false;
  if (permOk || anyPermOk || anyAccessOk) return <>{children}</>;
  if (allowSalesDirector && isSalesDirectorUser(user)) return <>{children}</>;
  const label =
    perm ?? anyPerm?.join(" / ") ?? anyAccess?.join(" / ") ?? "access";
  return <Forbidden page={label} />;
}

/**
 * SCM route guard — `scm.access` / `*` keep full access (unchanged); a
 * position granted the mapped SCM page-access area ALSO passes (additive).
 * `area` is one of the scm.<area> page keys. Thin wrapper over <Guard> so the
 * ~75 /scm/* routes stay a one-line change each.
 *
 * `allowSales` (owner rule 2026-07) — mirrors PageGuard's allowSales: a
 * Sales-department user (auth/salesAccess.isSalesStaff) is let through even
 * without the matrix page-access. Set on the Sales-Orders-area routes
 * (list + create + SO detail) AND on the Delivery-Order / Sales-Invoice READ
 * routes (list + detail only, NOT their create routes): the backend row-scopes
 * every read to own + downline (#400/#410, lib/salesScope) and strips cost/margin
 * from non-finance callers, so a salesperson sees the DO/SI generated from their
 * OWN Sales Orders — and nothing else. Safe: opens NO office/finance data.
 */
/** A renovation contract's old address: the order's own page, keeping where the link was going (#po-flags). */
function ContractMoved() {
  const { docNo = "" } = useParams();
  const { hash } = useLocation();
  return <Navigate replace to={`/scm/sales-orders/${encodeURIComponent(docNo)}${hash}`} />;
}

/** Bookmarks and shared links from before the project screens left /beta/ open the same screen at /renovation/. */
function BetaMoved() {
  const { pathname, search, hash } = useLocation();
  const renamed = pathname === "/beta/home" ? "/renovation/projects" : pathname.replace(/^\/beta\//, "/renovation/");
  return <Navigate replace to={`${renamed}${search}${hash}`} />;
}

function ScmGuard({
  area,
  allowSales = false,
  allowDirector = false,
  allowCapability,
  children,
}: {
  area: string;
  allowSales?: boolean;
  /* allowDirector (owner 2026-07-15) — a director (Sales Director / Super Admin /
   * Finance Manager) is let through even without the flat scm matrix row. Set on
   * the /scm HUB so the landing grid opens for directors, matching the sub-pages
   * that already carry allowSales; each card still enforces its own area key. */
  allowDirector?: boolean;
  /* allowCapability (2026-08-25) — admit a holder of this position capability
   * even without the area grant, mirroring the backend area guard's writeBypass.
   * Set on /scm/do-load so a storekeeper holding scm.do.load opens the scan-
   * confirm page though scm.sales.delivery is none; the page's one action still
   * hits the capability-gated status endpoint. */
  allowCapability?: string;
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  if (allowSales && isSalesStaff(user)) return <>{children}</>;
  if (allowDirector && isDirectorUser(user)) return <>{children}</>;
  if (allowCapability && (user?.position_capabilities ?? []).includes(allowCapability))
    return <>{children}</>;
  // SCM hub landing pages (area === "scm": /scm and the six sub-group hubs) are a
  // navigation INDEX, not a data surface — every tile is permission-filtered and
  // each real page still gates on its own area key. Admit any caller who holds ANY
  // scm.* page grant (mirrors the backend requireScmAccess umbrella), even without
  // the broad scm.access permission or a bare `scm` row: a Sales Director has
  // scm.sales=full but scm=none, so opens the hub and sees only their own modules
  // (owner 2026-07-20). Real pages stay individually gated, so this widens no data.
  if (area === "scm" && hasAnyScmPageAccess(user)) return <>{children}</>;
  return (
    <Guard perm="scm.access" anyAccess={[area]}>
      {children}
    </Guard>
  );
}

/**
 * Delivery Returns route guard — Sales-access model. Denies BEFORE mount for
 * ANY Sales-department user — INCLUDING the Sales Director (owner rule, 2026-07:
 * Delivery Returns is hidden from all Sales staff, director too; every OTHER
 * sales-restricted item stays director-visible) — so the page component never
 * mounts and none of its data hooks fire (OFF, not hidden). Everyone else falls
 * through to the normal scm.sales.returns area guard. Also wraps the
 * delivery-return report route (the off-not-hide fix). Backend remains the
 * source of truth; this is nav-consistent defence-in-depth for a typed URL.
 */
function DeliveryReturnsGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (isSalesStaff(user)) return <Forbidden page="scm.sales.returns" />;
  return <ScmGuard area="scm.sales.returns">{children}</ScmGuard>;
}

/**
 * SO Maintenance route guard — gated on the BACKEND's answer,
 * `scm.maintenance.open` (backend services/capabilities.ts, resolved once on
 * /auth/me). A refused caller is Forbidden BEFORE the page mounts, so none of
 * the maintenance data hooks fire (OFF, not hidden).
 *
 * WAS `isDirectorUser(user)`, a FRONTEND re-derivation, and it was the wrong
 * cohort. That predicate resolves {`*`, Super Admin, Sales Director, Finance
 * Manager}. Every write on the page passes houzs-perms.canWriteScmConfig, which
 * admits {`*`, flat-key holders, Procurement/Purchasing, Operation Manager,
 * Operation Executive, Logistic Admin, Super Admin}. The two agree on Super
 * Admin and `*` and disagree about everyone else — so the four positions the
 * owner ruled on 2026-07-18 must be able to DO master-data writes were bounced
 * to <Forbidden> at a door the API would have opened. Fixing the page's
 * read-only banner does not reach this: the banner lives inside a route those
 * positions never mounted.
 *
 * The capability is the union of the write tier and the director read-only tier,
 * so it is ADDITIVE — no one who could open this page before loses it, and the
 * owner's 2026-07-15 exclusion of non-director Sales still holds (the sales
 * cohort satisfies neither term). Pinned in backend/tests/capabilities.test.ts.
 *
 * Same capability drives the SO-list toolbar button (MfgSalesOrdersList
 * `canMaintain`) and both mobile sites (MobileApp's menu row + overlay), which
 * is the point: ONE logic layer, computed once, consumed by desktop and phone.
 */
function SoMaintenanceGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  // A signed-in user whose capability set never arrived is a BROKEN DEPLOY, not
  // an unprivileged user. Both deny — failing closed is mandatory — but they
  // must not say the same thing: "you don't have permission" sends the operator
  // to an administrator, who will find nothing wrong with their role.
  if (capabilitiesUnresolved(user)) {
    return (
      <Forbidden
        page="scm.sales.orders"
        reason="We couldn't load your permissions, so this page stayed shut. This is a system problem, not a change to your access — reload the page, and tell IT if it keeps happening."
      />
    );
  }
  if (!capability(user, "scm.maintenance.open")) return <Forbidden page="scm.sales.orders" />;
  return <>{children}</>;
}

/**
 * Fair Report route guard — management + the Sales Director only, mirroring the
 * backend fairReportAccess cohort (auth/salesAccess.canViewFairReport =
 * management OR Sales Director). Ordinary sales / office are Forbidden BEFORE the
 * page mounts, so none of the report's data hooks fire (off, not hidden). The
 * PER-STAGE split (a Sales Director sees the SO tab only) is enforced inside the
 * page via fairAllowedStages, and the backend still 403s every refused stage.
 */
function FairReportGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!canViewFairReport(user)) return <Forbidden page="reports.fair" />;
  return <>{children}</>;
}

/** Conts (owner decision C7): an address of a switched-off module opens the home page instead —
 *  typed, bookmarked, or sent by Property OS's frame (conts/embed.ts). */
function ContsModuleGate({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  if (isContsHiddenPath(pathname)) return <Navigate to={CONTS_HOME} replace />;
  return <>{children}</>;
}


export default function App() {
  return (
    <GlobalSearchProvider>
      <NotificationsProvider>
      <BreadcrumbsProvider>
      <BrowserPushSink />
      <AnnouncementBanner />
      <LazySlot resetKey="pending-reminder" fallback={null}><PendingTasksReminder /></LazySlot>
      {/* Conts: the quick-add button and the assistant serve Houzs areas that are not used here. */}
      {CONTS_EXTRAS && <QuickActionsFAB />}
      <BackToTopFAB />
      <BackTrailRecorder />
      <AssistantPanelProvider>
        {CONTS_EXTRAS && <AssistantLauncher />}
        <AssistantPanel />
      </AssistantPanelProvider>
      <IosInstallGuide />
      <AndroidInstallGuide />
      <Layout>
        <StaffRoutes />
      </Layout>
      </BreadcrumbsProvider>
      </NotificationsProvider>
    </GlobalSearchProvider>
  );
}

/** Every staff page behind its own guard: the computer shell's content, also shown inside the phone's frame. */
export function StaffRoutes() {
  // Draws the open page again when the day turns, so none keeps yesterday as today.
  useToday();
  return (
        <RouteCrashBoundary>
        <Suspense fallback={<PageSkeleton />}>
        <ContsModuleGate>
        <Routes>
        {/* Landing → Overview workspace home (P1). */}
        <Route path="/" element={<Navigate to={CONTS_HOME} replace />} />
        <Route
          path="/assr"
          element={
            <PageGuard page="service_cases" allowSales>
              <ServiceCases />
            </PageGuard>
          }
        />
        <Route
          path="/assr/:id"
          element={
            /* allowSales, to match its three siblings (/assr, /my-cases,
               /my-cases/:id) and — the part that actually decides it — to match
               the API. The case-detail read is
               `app.get("/:id{[0-9]+}", requireServiceCaseAccess())`
               (routes/assr.ts), and requireServiceCaseAccess admits Sales via
               canAccessServiceCases → isSalesUser, with the rows still scoped to
               self+downline by assrVisibleUserIds. Without this word a Sales rep
               could open the case LIST, click a row, and hit <Forbidden> on a
               case the backend would have served them.

               A NON-director Sales rep, though, gets bounced to the READ-ONLY
               My Cases detail (below) BEFORE this editable board detail renders
               — owner 2026-07-23: "sales agent 不应该有 edit case 功能". Reps can
               still raise cases (the create panel + FAB stay open to them), but
               every existing case opens read-only. Ops + Sales Directors keep the
               editable board. */
            <SalesRepCaseDetailRoute />
          }
        />
        <Route
          path="/sales"
          element={
            <PageGuard page="sales">
              <Sales />
            </PageGuard>
          }
        />
        <Route
          path="/my-cases"
          element={
            <PageGuard page="service_cases.my_cases" allowSales>
              <MyCases />
            </PageGuard>
          }
        />
        <Route
          path="/my-cases/:id"
          element={
            <PageGuard page="service_cases.my_cases" allowSales>
              <>
                <MyCases />
                <MyCaseDetail />
              </>
            </PageGuard>
          }
        />
        <Route
          path="/projects"
          element={
            <PageGuard page="projects">
              <Projects />
            </PageGuard>
          }
        />
        <Route
          path="/projects/:id"
          element={
            <PageGuard page="projects.list">
              <ProjectDetail />
            </PageGuard>
          }
        />
        {/* Beta Home became the Project list (owner, 23 Oct 2026); its old address still opens it. */}
        <Route path="/beta/home" element={<BetaMoved />} />
        <Route path="/renovation/projects" element={<PageGuard page="projects.list"><RenovationBetaHome /></PageGuard>} />
        <Route path="/renovation/calendar" element={<PageGuard page="projects.list"><RenovationBetaCalendar /></PageGuard>} />
        {/* Handover snag list (TODO item 17): the open defects of every project, and the company's handover checklists. */}
        <Route path="/renovation/defects" element={<PageGuard page="projects.defects"><RenovationBetaDefectQueue /></PageGuard>} />
        <Route path="/renovation/site-tasks" element={<PageGuard page="projects.list"><RenovationBetaSiteTasks /></PageGuard>} />
        <Route path="/renovation/handover-checklists" element={<PageGuard page="projects.handover"><RenovationBetaHandoverTemplates /></PageGuard>} />
        <Route path="/renovation/projects/:id" element={<PageGuard page="projects.list"><RenovationBetaWorkspace /></PageGuard>} />
        <Route path="/beta/projects" element={<BetaMoved />} />
        <Route path="/beta/calendar" element={<BetaMoved />} />
        <Route path="/beta/defects" element={<BetaMoved />} />
        <Route path="/beta/site-tasks" element={<BetaMoved />} />
        <Route path="/beta/handover-checklists" element={<BetaMoved />} />
        <Route path="/beta/projects/:id" element={<BetaMoved />} />
        <Route
          path="/fair-report-fill"
          element={
            <PageGuard page="projects">
              <FairReportFill />
            </PageGuard>
          }
        />
        <Route
          path="/setup-invoice"
          element={
            <PageGuard page="projects">
              <SetupInvoiceFill />
            </PageGuard>
          }
        />
        <Route
          path="/schedule-reconcile"
          element={
            <PageGuard page="projects">
              <ScheduleReconcile />
            </PageGuard>
          }
        />
        <Route
          path="/settings"
          element={
            <PageGuard page="settings" minLevel="full">
              <Settings />
            </PageGuard>
          }
        />
        {/* Agent console — owner/IT only (wildcard). Runtime governance for the
            agent fleet: pause/kill, autonomy gates, proposals + findings, the
            learned-tuning approvals, and the per-agent teaching notebook. */}
        <Route path="/agents" element={<Guard anyPerm={["*"]}><Agents /></Guard>} />
        {/* No permission gate: the Assistant is open to every authenticated staff
            member, and what each may SEE is scoped server-side per position
            (services/assistant-scope.ts). Gating the door again here would only
            hide the feature from the people the scoping already protects. */}
        <Route path="/assistant" element={<AssistantGuard><Assistant /></AssistantGuard>} />
        {/* No permission gate: any signed-in person sees only their OWN waiting AI changes (the server filters). */}
        <Route path="/ai-actions" element={<AiActions />} />
        <Route path="/system-health" element={<SystemHealthMoved />} />
        <Route
          path="/audit-trail"
          element={
            <PageGuard page="system_health">
              <AuditTrail />
            </PageGuard>
          }
        />
        {/* AutoCount Sync — the read of scm.autocount_outbox. Gated on the same
            two keys the endpoint accepts, so the nav row, this door and the
            server all agree; the server is still the boundary. */}
        <Route
          path="/autocount-sync"
          element={
            <Guard anyPerm={["*", "scm.autocount.read", "settings.manage"]}>
              <AutoCountSync />
            </Guard>
          }
        />
        {/* Venture Portal Feed — the live sales-order feed to the portal that
            pays Revenue Department commission, and its settings. anyPerm
            mirrors the two keys the endpoint's READ half accepts; changing
            anything needs scm.venture_portal.manage, which the server checks
            per request and the page reflects in `canManage`. This door only
            decides whether the page opens. */}
        <Route
          path="/venture-portal-feed"
          element={
            <Guard anyPerm={["*", "scm.venture_portal.read", "settings.manage"]}>
              <VenturePortalFeed />
            </Guard>
          }
        />
        {/* Go-live Change Log — who changed which document since the system was
            opened to staff. anyPerm mirrors the two keys GET /api/scm/change-log
            accepts; the server is still the boundary, this only decides whether
            the door opens. */}
        <Route
          path="/change-log"
          element={
            <Guard anyPerm={["*", "scm.changelog.read", "settings.manage"]}>
              <ChangeLog />
            </Guard>
          }
        />
        <Route
          path="/team"
          element={
            <PageGuard page="team" allowSalesDirector>
              <Team />
            </PageGuard>
          }
        />
        {/* ── Announcements — office-wide notices + read receipts. NO permission
            gate (owner restated 2026-07-21: announcements are readable by EVERY
            active user), so this is a bare route like / and /profile — the whole
            tree already sits inside <AuthGate>, which is the authentication the
            page needs. It used to be `<Guard perm="announcements.read">`, but
            that verb is the ADMIN list/composer permission an ordinary
            salesperson never holds, so the notice pop-up's "Read SOP" /
            "View details" button landed them on Forbidden. The mobile shell
            already showed the same screen to everyone; this closes the desktop
            half. Nothing leaks: GET /api/announcements audience-filters a
            non-manager caller to the live notices addressed to them (the same
            filter /banner has always run), and every write action on the page
            keys off `canWrite` = announcements.write / Sales Director, which the
            backend re-checks. ── */}
        <Route path="/announcements" element={<Announcements />} />
        {/* Fleet Health — Fleet Maintenance & Compliance Phase 1 dashboard.
            Gated on the flat fleet.read permission; fleet.write covers the
            mutations (backend re-checks). Desktop ops screen. */}
        <Route path="/fleet-health" element={<Guard perm="fleet.read"><FleetHealth /></Guard>} />
        {/* One lorry's FULL record. The Fleet Health drawer is the quick look —
            "can I use this today" — and everything else lives here (owner
            2026-08-02: "要不然界面会显得非常乱"). Same fleet.read gate. */}
        <Route path="/fleet-health/:lorryId" element={<Guard perm="fleet.read"><LorryRecord /></Guard>} />
        {/* ── Mail Center — shared inbox. Permission-gated on mail_center.read
            (the per-user mailbox scope is enforced server-side; reads/replies
            aren't gated by a permission key, only by mailbox ownership). The
            literal /mail-center route precedes /mail-center/:id. Compose is a
            modal opened from the inbox, not its own route. ── */}
        <Route
          path="/mail-center"
          element={
            <Guard perm="mail_center.read">
              <MailInbox />
            </Guard>
          }
        />
        <Route
          path="/mail-center/:id"
          element={
            <Guard perm="mail_center.read">
              <MailThread />
            </Guard>
          }
        />
        {/* ── Supply Chain (vendored 2990's SCM) — scm.access-gated /scm/*;
            Owner / IT Admin pass via their "*" wildcard (can() short-circuits "*"). ── */}
        <Route
          path="/scm/suppliers"
          element={
            <ScmGuard area="scm.procurement.suppliers">
              <ScmSuppliers />
            </ScmGuard>
          }
        />
        {/* Vendored 2990's Purchase Order pages. /new + /from-so precede /:id so
            the literal segments match before the param route. Each page is wrapped
            in <Scm2990Shell> for the Notify/Confirm/dialog-service providers. */}
        <Route path="/scm/sku-composition" element={<ScmGuard area="scm.procurement.production"><Scm2990Shell><ScmSkuComposition /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/production-orders" element={<ScmGuard area="scm.procurement.production"><Scm2990Shell><ScmProductionOrders /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/production-orders/new" element={<ScmGuard area="scm.procurement.production"><Scm2990Shell><ScmProductionOrderNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/production-orders/from-so" element={<ScmGuard area="scm.procurement.production"><Scm2990Shell><ScmProductionOrderFromSo /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/production-orders/:id" element={<ScmGuard area="scm.procurement.production"><Scm2990Shell><ScmProductionOrderDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-orders" element={<ScmGuard area="scm.procurement.po"><Scm2990Shell><ScmPurchaseOrders /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-orders/new" element={<ScmGuard area="scm.procurement.po"><Scm2990Shell><ScmPurchaseOrderNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-orders/from-so" element={<ScmGuard area="scm.procurement.po"><Scm2990Shell><ScmPurchaseOrderFromSo /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-orders/from-production" element={<ScmGuard area="scm.procurement.production"><Scm2990Shell><ScmPurchaseOrderFromProduction /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-orders/:id" element={<ScmGuard area="scm.procurement.po"><Scm2990Shell><ScmPurchaseOrderDetail /></Scm2990Shell></ScmGuard>} />
        {/* PO amendment / revision queue + job card (Houzs, mig 0192). Same
            Procurement-PO area guard as the Purchase Orders list; the finer
            scm.po_amendment.* gates layer on inside the pages + backend. The
            literal /po-amendments segments precede the PO /:id route above only
            in the sidebar sense — routes are matched exactly, so order is safe. */}
        <Route path="/scm/po-amendments" element={<ScmGuard area="scm.procurement.po"><Scm2990Shell><ScmPoAmendments /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/po-amendments/:id" element={<ScmGuard area="scm.procurement.po"><Scm2990Shell><ScmPoAmendmentDetail /></Scm2990Shell></ScmGuard>} />
        {/* Cancellation requests (owner 2026-09-08) — one inbox for both documents; a
            row's actions still hit the per-document routes behind their own area guards. */}
        <Route path="/scm/cancel-requests" element={<ScmGuard area="scm" allowDirector><Scm2990Shell><ScmCancelRequests /></Scm2990Shell></ScmGuard>} />
        {/* Fair links still to settle (owner 2026-09-13). Same guard as the SO
            list — deciding which exhibition a sale belongs to is a sales-order
            decision, and the row's own write goes through the SO routes. */}
        <Route path="/scm/fair-pending" element={<ScmGuard area="scm" allowDirector><Scm2990Shell><ScmFairPending /></Scm2990Shell></ScmGuard>} />
        {/* Vendored 2990's MRP + read/list pages. Each wrapped in <Scm2990Shell>.
            product-models list precedes /:id so the literal segment matches first. */}
        <Route path="/scm/mrp" element={<ScmGuard area="scm.procurement.mrp"><Scm2990Shell><ScmMrp /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/hinlim-stock" element={<ScmGuard area="scm.procurement.hinlim_stock"><Scm2990Shell><ScmHinlimStock /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/accounting" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmAccounting /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/daily-bank" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmDailyBank /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/merchant-recon" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmMerchantRecon /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/bank-recon" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmBankRecon /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/unmatched-payments" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmUnmatchedPayments /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/settlement-setup" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmSettlementSetup /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/outstanding" element={<ScmGuard area="scm.finance.outstanding"><Scm2990Shell><ScmOutstanding /></Scm2990Shell></ScmGuard>} />
        {/* Delivered-but-not-billed, aged. Same area key as Outstanding — it is the
            money answer to the question that page's DO tab asks with a status flag. */}
        <Route path="/scm/unbilled-deliveries" element={<ScmGuard area="scm.finance.outstanding"><Scm2990Shell><ScmUnbilledDeliveries /></Scm2990Shell></ScmGuard>} />
        {/* Currencies master (Phase 1-A FX) — owner-maintained currency + rate
            table feeding the GRN / PI / PV foreign-currency posting. Gated on the
            flat scm.currency.manage permission (Owner / IT Admin cover it via *). */}
        <Route path="/scm/currencies" element={<Guard anyPerm={["*", "scm.currency.manage"]}><Scm2990Shell><ScmCurrencies /></Scm2990Shell></Guard>} />
        <Route path="/scm/fabric-tracking" element={<ScmGuard area="scm.procurement.products"><Scm2990Shell><ScmFabricTracking /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/loading-list" element={<ScmGuard area="scm.warehouse.inventory"><Scm2990Shell><ScmLoadingList /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/warehouses" element={<ScmGuard area="scm.warehouse.inventory"><Scm2990Shell><ScmWarehouses /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/warehouses/racks" element={<ScmGuard area="scm.warehouse.inventory"><Scm2990Shell><ScmWarehouseRacks /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/products" element={<ScmGuard area="scm.procurement.products"><Scm2990Shell><ScmProducts /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/categories" element={<ScmGuard area="scm.procurement.products"><Scm2990Shell><ScmCategories /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/product-models" element={<ScmGuard area="scm.procurement.products"><Scm2990Shell><ScmProductModels /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/product-models/:id" element={<ScmGuard area="scm.procurement.products"><Scm2990Shell><ScmProductModelDetail /></Scm2990Shell></ScmGuard>} />
        {/* TEMP — vendored 2990's GRN + Purchase Invoice pages (wave 3), parallel
            to the native /scm/* below. Each wrapped in <Scm2990Shell>. Literal
            segments (/new, /from-po, /from-grn) precede /:id so they match first. */}
        <Route path="/scm/grns" element={<ScmGuard area="scm.procurement.grn"><Scm2990Shell><ScmGoodsReceived /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/grns/new" element={<ScmGuard area="scm.procurement.grn"><Scm2990Shell><ScmGrnNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/grns/from-po" element={<ScmGuard area="scm.procurement.grn"><Scm2990Shell><ScmGrnFromPo /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/grns/:id" element={<ScmGuard area="scm.procurement.grn"><Scm2990Shell><ScmGoodsReceivedDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-invoices" element={<ScmGuard area="scm.procurement.pi"><Scm2990Shell><ScmPurchaseInvoices /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-invoices/new" element={<ScmGuard area="scm.procurement.pi"><Scm2990Shell><ScmPurchaseInvoiceNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-invoices/from-grn" element={<ScmGuard area="scm.procurement.pi"><Scm2990Shell><ScmPurchaseInvoiceFromGrn /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-invoices/:id" element={<ScmGuard area="scm.procurement.pi"><Scm2990Shell><ScmPurchaseInvoiceDetail /></Scm2990Shell></ScmGuard>} />
        {/* Payment Vouchers — standalone AP cash-out doc (port of 2990 0189/0202,
            Phase 1-B MYR). Gated on the finance area; /new precedes /:id. */}
        <Route path="/scm/payment-vouchers" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmPaymentVouchers /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/payment-listing" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmPaymentListing /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/payment-vouchers/new" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmPaymentVoucherNew /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/payment-vouchers/scan" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmPaymentVoucherScan /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/chart-of-accounts" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmChartOfAccounts /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/ledger-setup" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsLedgerSetup /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/party-ledger" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsPartyLedger /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/limit-requests" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsLimitRequests /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/payment-requests" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsPaymentRequests /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/payment-requests/:kind/:id" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsPaymentRequestDetail /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/staff-banks" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsStaffBanks /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/staff-emails" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsStaffEmails /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/petty-cash" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsPettyCash /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/petty-cash/:id" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsPettyCashFloat /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/debtors" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsDebtors /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/einvoice" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsEInvoice /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/commission" element={<Guard anyPerm={["*"]}><Scm2990Shell><ContsCommission /></Scm2990Shell></Guard>} />
        {/* Everyone signed in: the backend answers each person with only their own commission (a scheme's sales manager also
            sees and sets that scheme; management sees all). */}
        <Route path="/scm/my-commission" element={<Scm2990Shell><ContsCommission /></Scm2990Shell>} />
        <Route path="/scm/reno-projects" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsRenoProjects /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/rental-unit-costs" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsRentalUnitCosts /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/department-spend" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsDepartmentSpend /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        {/* The Cleaning P&L page became Profit and loss · Cleaning, its Checks with it (chew, 22 Dec 2026). */}
        <Route path="/scm/cleaning-pnl" element={<Navigate to="/scm/pnl?view=cleaning" replace />} />
        {/* Profit and loss by department (finance, 18 Dec 2026): ?view=overall|rental|cleaning|maintenance|renovation|company,
            picked on the page (owner, 29 Dec 2026). */}
        <Route path="/scm/pnl" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsProfitAndLoss /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        {/* Receipts and payments, in the Profit and loss's format (owner, 28 Dec 2026): the same ?view=, picked on the page. */}
        <Route path="/scm/receipts-and-payments" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsReceiptsAndPayments /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/maintenance-spend" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsMaintenanceSpend /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/ai-usage" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ContsAiUsage /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/other-debtors" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmOtherDebtors /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/receipts" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmReceipts /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        <Route path="/scm/official-receipts" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmOfficialReceipts /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/ap-invoices" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmApInvoices /></Scm2990Shell></ScmGuard>} />
        {/* Supplier bills booked more than once (ported from Houzs), reached from the AP invoices page. */}
        <Route path="/scm/ap-invoices/duplicates" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmDuplicateSupplierBills /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/ap-invoices/scan" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmPaymentVoucherScan target="ap" /></Scm2990Shell></ScmGuard>} />
        {/* Credit and debit notes (owner 2026-09-12; docs/bugs/0827). */}
        <Route path="/scm/credit-notes" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmCreditNotes /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/deposit-invoices" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmDepositInvoices /></Scm2990Shell></ScmGuard>} />
        {/* The Forecast P&L (owner 2026-09-21): targets on the P&L's own tree; nothing posts. */}
        <Route path="/scm/forecast" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmForecastPnl /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/finance-dashboard" element={<ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmFinanceDashboard /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/payment-vouchers/:id" element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><Scm2990Shell><ScmPaymentVoucherDetail /></Scm2990Shell></ScmGuard></ContsLedgerGate>} />
        {/* TEMP — vendored 2990's stock-movement pages (wave 4: Adjustments /
            Transfers / Takes), parallel to the native /scm/* below. Each wrapped
            in <Scm2990Shell>. Literal /new precedes /:id so it matches first. */}
        {/* Adjustment writes hit POST /inventory/adjustments, now gated on
            scm.warehouse.adjustments server-side by its own area-guard sub-mount
            (scm/index.ts) — split off inventory-view because adjusting changes
            valuation. Guard the route on that same key so a position with
            inventory-view but no adjustments grant reaches Inventory, not this. */}
        <Route path="/scm/stock-adjustments" element={<ScmGuard area="scm.warehouse.adjustments"><Scm2990Shell><ScmStockAdjustments /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-adjustments/new" element={<ScmGuard area="scm.warehouse.adjustments"><Scm2990Shell><ScmStockAdjustmentNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-adjustments/:id" element={<ScmGuard area="scm.warehouse.adjustments"><Scm2990Shell><ScmStockAdjustmentDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-adjustments/:id/edit" element={<ScmGuard area="scm.warehouse.adjustments"><Scm2990Shell><ScmStockAdjustmentEdit /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-transfers" element={<ScmGuard area="scm.warehouse.transfers"><Scm2990Shell><ScmStockTransfers /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-transfers/new" element={<ScmGuard area="scm.warehouse.transfers"><Scm2990Shell><ScmStockTransferNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-transfers/:id" element={<ScmGuard area="scm.warehouse.transfers"><Scm2990Shell><ScmStockTransferDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-takes" element={<ScmGuard area="scm.warehouse.stock_take"><Scm2990Shell><ScmStockTakes /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-takes/new" element={<ScmGuard area="scm.warehouse.stock_take"><Scm2990Shell><ScmStockTakeNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/stock-takes/:id" element={<ScmGuard area="scm.warehouse.stock_take"><Scm2990Shell><ScmStockTakeDetail /></Scm2990Shell></ScmGuard>} />
        {/* HR / Commission. Flat <Guard>, NOT <ScmGuard>: HR has no L2 page-access
            area, and the report returns every colleague's pay — it must not ride
            the broad scm.access umbrella. Same two keys the backend checks.
            Settings takes scm.hr.manage alone: without it every control on the
            page 403s, so a read-only holder gets the report instead.

            scm.hr.close / scm.hr.reopen are NOT route keys. They gate the two
            payout-approval buttons inside the Commission page and are checked
            there; a holder of either still needs scm.hr.read to get in, because
            the API will not show them the period to approve. */}
        <Route path="/scm/hr/commission" element={<Guard anyPerm={["*", "scm.hr.read", "scm.hr.manage"]}><Scm2990Shell><ScmHrCommission /></Scm2990Shell></Guard>} />
        <Route path="/scm/hr/settings" element={<Guard anyPerm={["*", "scm.hr.manage"]}><Scm2990Shell><ScmHrSettings /></Scm2990Shell></Guard>} />
        {/* TEMP — vendored 2990's PR / Inventory / Stock Card / Supplier Detail /
            Drivers pages (this wave), parallel to the native /scm/* below. Each
            wrapped in <Scm2990Shell>. Literal segments (/new, /stock-card)
            precede the /:id routes so they match first. */}
        <Route path="/scm/purchase-returns" element={<ScmGuard area="scm.procurement.pr"><Scm2990Shell><ScmPurchaseReturns /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-returns/new" element={<ScmGuard area="scm.procurement.pr"><Scm2990Shell><ScmPurchaseReturnNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-returns/:id" element={<ScmGuard area="scm.procurement.pr"><Scm2990Shell><ScmPurchaseReturnDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/inventory" element={<ScmGuard area="scm.warehouse.inventory"><Scm2990Shell><ScmInventory /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/inventory/stock-card/:itemCode" element={<ScmGuard area="scm.warehouse.inventory"><Scm2990Shell><ScmStockCard /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/suppliers/:id" element={<ScmGuard area="scm.procurement.suppliers"><Scm2990Shell><ScmSupplierDetail /></Scm2990Shell></ScmGuard>} />
        {/* /scm/drivers is RETIRED (owner 2026-07-17: "fleet 里面也是有 driver，
            所以我都不需要多一个 driver"). Its page is now the Drivers section of
            /scm/fleet, which carries the same scm.transportation.drivers gate.
            Route deliberately NOT mounted — "off, not hide": no nav entry, no
            route, no prefetch, so nothing mounts and no query fires. Do not
            re-add this route. */}
        {/* Delivery Planning + TMS Stage 3 — all under the existing scm.transportation.drivers area. */}
        <Route path="/scm/delivery-planning"         element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDeliveryPlanning /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/dp-orders"                 element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDpOrders /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/trips"                     element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmTrips /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-planning-regions" element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDeliveryPlanningRegions /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-residence-rules"  element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDeliveryResidenceRules /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-zones"            element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDeliveryZones /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-rate-cards"       element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDeliveryRateCards /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/auto-schedule"             element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmAutoSchedule /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/driver-leave"              element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDriverLeave /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/threepl-companies"         element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmThreePLCompanies /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/fleet"                     element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmFleet /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-maintenance"      element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmDeliveryMaintenance /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/lorry-capacity"            element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmLorryCapacity /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/fleet-day"                 element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmFleetDay /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/fleet-run-sheet"           element={<ScmGuard area="scm.transportation.drivers"><Scm2990Shell><ScmFleetRunSheet /></Scm2990Shell></ScmGuard>} />
        {/* Supply Chain Hub — section landing page (main app layout, NOT the 2990 shell). */}
        <Route path="/scm" element={<ScmGuard area="scm" allowDirector><ScmHub /></ScmGuard>} />
        {/* Nick 2026-07-09 — Level 2 sub-group hubs (mirror /projects?view=hub).
            Each renders NAV_TABS children of the corresponding scm sub-group as
            a card grid. Same ScmGuard as ScmHub — a role with any SCM access
            passes; per-card visibility inside the hub is filtered against
            NAV_TABS' own permission fields. */}
        <Route path="/scm/sales-order"    element={<ScmGuard area="scm"><ScmSubgroupHub groupId="scm-sales"          description="Pick a section — sales orders, delivery orders, invoices or returns." /></ScmGuard>} />
        <Route path="/scm/consignment"    element={<ScmGuard area="scm"><ScmSubgroupHub groupId="scm-consignment"    description="Consignment flow — orders, notes, returns and their purchase-side counterparts." /></ScmGuard>} />
        <Route path="/scm/procurement"    element={<ScmGuard area="scm"><ScmSubgroupHub groupId="scm-procurement"    description="Procurement flow — products, suppliers, MRP, POs, receipts, invoices and returns." /></ScmGuard>} />
        <Route path="/scm/transportation" element={<ScmGuard area="scm"><ScmSubgroupHub groupId="scm-transportation" description="Delivery planning, fleet, lorry capacity, drivers and regions." /></ScmGuard>} />
        <Route path="/scm/warehouse"      element={<ScmGuard area="scm"><ScmSubgroupHub groupId="scm-warehouse"      description="Warehouses, inventory, adjustments, transfers and stock take." /></ScmGuard>} />
        {/* Conts: /scm/finance is Finance's To do for whoever opens the Ledger (the menu for anyone else); the menu
            hub it used to be lives on at /scm/finance/menu. */}
        <Route path="/scm/finance"        element={<ScmGuard area="scm"><ContsFinanceHome /></ScmGuard>} />
        <Route path="/scm/finance/menu"   element={<ScmGuard area="scm"><ContsFinanceMenu /></ScmGuard>} />
        <Route path="/scm/finance/rules"  element={<ContsLedgerGate><ScmGuard area="scm.finance.accounting"><ContsFinanceTodoRules /></ScmGuard></ContsLedgerGate>} />
        {/* Sales Orders READ side (vendored). The literal /maintenance route
            MUST precede /:docNo so 'maintenance' isn't caught as a doc number.
            2990 uses :docNo (not :id) for the SO detail. */}
        <Route path="/scm/sales-orders" element={<ScmGuard area="scm.sales.orders" allowSales><Scm2990Shell><ScmSalesOrders /></Scm2990Shell></ScmGuard>} />
        {/* SO amendment / revision queue (Phase 1-C). Sales-Orders-area surface —
            same ScmGuard + allowSales as the Sales Orders list, so a salesperson
            reaches their own amendments (Owner 2026-07-16); the backend scopes the
            list/detail to their own+downline SOs. Directors / office / `*` and any
            amendment-perm holder pass via the area key. */}
        <Route path="/scm/amendments" element={<ScmGuard area="scm.sales.amendments" allowSales><Scm2990Shell><ScmAmendments /></Scm2990Shell></ScmGuard>} />
        {/* Amendment job card — before/after diff detail for one revision. Same
            guard as the queue; reached by double-clicking a queue row. */}
        <Route path="/scm/amendments/:id" element={<ScmGuard area="scm.sales.amendments" allowSales><Scm2990Shell><ScmAmendmentDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-orders/maintenance" element={<SoMaintenanceGuard><Scm2990Shell><ScmSalesOrderMaintenance /></Scm2990Shell></SoMaintenanceGuard>} />
        {/* Literal /new + /generate MUST precede /:docNo so they match first.
            All Sales-Orders-area routes carry allowSales so a rep reaches their
            own SO list / create / detail without the matrix page-access. */}
        <Route path="/scm/sales-orders/new" element={<ScmGuard area="scm.sales.orders" allowSales><Scm2990Shell><ScmSalesOrderNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-orders/new/guided" element={<ScmGuard area="scm.sales.orders" allowSales><Scm2990Shell><ScmSalesOrderNewGuided /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-orders/new/from-products" element={<ScmGuard area="scm.sales.orders" allowSales><Scm2990Shell><ScmSalesOrderNewFromProducts /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-orders/generate" element={<ScmGuard area="scm.sales.orders" allowSales><Scm2990Shell><ScmSoFromProducts /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-orders/:docNo" element={<ScmGuard area="scm.sales.orders" allowSales><Scm2990Shell><ScmSalesOrderDetail /></Scm2990Shell></ScmGuard>} />
        {/* Renovation sales documents (Conts, 2026-10-09). Sales Orders area; writes check scm.renovation.* on the server. */}
        <Route path="/scm/renovation/quotations" element={<ScmGuard area="scm.sales.quotations"><Scm2990Shell><RenoQuotationsList /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/renovation/quotations/new" element={<ScmGuard area="scm.sales.quotations"><Scm2990Shell><ScmSalesOrderNew asQuotation /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/renovation/quotations/:id" element={<ScmGuard area="scm.sales.quotations"><Scm2990Shell><RenoQuotationDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/renovation/templates" element={<ScmGuard area="scm.sales.quotations"><Scm2990Shell><RenoQuotationTemplates /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/renovation/templates/:id" element={<ScmGuard area="scm.sales.quotations"><Scm2990Shell><RenoOldTemplateAddress /></Scm2990Shell></ScmGuard>} />
        {/* The Packages module (owner, 20 Nov 2026): Sales order > Packages. */}
        <Route path="/scm/renovation/packages" element={<ScmGuard area="scm.sales.packages"><Scm2990Shell><RenoPackages /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/renovation/packages/new" element={<ScmGuard area="scm.sales.packages"><Scm2990Shell><RenoPackageSetup /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/renovation/packages/:id" element={<ScmGuard area="scm.sales.packages"><Scm2990Shell><RenoPackageEditor /></Scm2990Shell></ScmGuard>} />
        {/* One sales order, one page (owner, 3 Nov 2026): the contract's sections are on the order's page. */}
        <Route path="/scm/renovation/contracts/:docNo" element={<ContractMoved />} />
        <Route path="/scm/renovation/variation-orders/:id" element={<ScmGuard area="scm.sales.amendments"><Scm2990Shell><RenoVariationOrderEditor /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/renovation/settings" element={<ScmGuard area="scm.sales.orders"><Scm2990Shell><RenoSettings /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/document-files/import" element={<ScmGuard area="scm.sales.orders"><Scm2990Shell><ScmDocumentFilesImport /></Scm2990Shell></ScmGuard>} />
        {/* SCM Reports v2 — AutoCount-style detail listings. Each wrapped in <Scm2990Shell>. */}
        <Route path="/scm/reports/sales-order-detail-listing" element={<ScmGuard area="scm.sales.orders"><Scm2990Shell><ScmSoDetailListing /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/reports/delivery-order-detail-listing" element={<ScmGuard area="scm.sales.delivery"><Scm2990Shell><ScmDoDetailListing /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/reports/sales-invoice-detail-listing" element={<ScmGuard area="scm.sales.invoices"><Scm2990Shell><ScmSiDetailListing /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/reports/delivery-return-detail-listing" element={<DeliveryReturnsGuard><Scm2990Shell><ScmDrDetailListing /></Scm2990Shell></DeliveryReturnsGuard>} />
        {/* Fair Report — exhibition-performance report (SO / DO / Invoice stages).
            Top-level /reports/* (not nested under /scm) so it reads as a clean
            management report, not a deep SCM leaf. Management + Sales Director
            only (FairReportGuard mirrors the backend fairReportAccess cohort). */}
        <Route path="/reports/fair-report" element={<FairReportGuard><Scm2990Shell><FairReport /></Scm2990Shell></FairReportGuard>} />
        {/* allowSales — a salesperson READS the DO list/detail generated from
            their own SOs (backend row-scopes own+downline, strips cost/margin).
            Create routes below deliberately OMIT allowSales (read-only). */}
        <Route path="/scm/delivery-orders" element={<ScmGuard area="scm.sales.delivery" allowSales><Scm2990Shell><ScmDeliveryOrders /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-orders/new" element={<ScmGuard area="scm.sales.delivery"><Scm2990Shell><ScmDeliveryOrderNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-orders/from-so" element={<ScmGuard area="scm.sales.delivery"><Scm2990Shell><ScmDeliveryOrderFromSo /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-orders/:id" element={<ScmGuard area="scm.sales.delivery" allowSales><Scm2990Shell><ScmDeliveryOrderDetail /></Scm2990Shell></ScmGuard>} />
        {/* The DO print's "SCAN · MARK LOADED" QR lands here (warehouse loading confirmation). */}
        <Route path="/scm/do-load" element={<ScmGuard area="scm.sales.delivery" allowSales allowCapability="scm.do.load"><Scm2990Shell><ScmDoLoadScan /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-invoices" element={<ScmGuard area="scm.sales.invoices" allowSales><Scm2990Shell><ScmSalesInvoices /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-invoices/new" element={<ScmGuard area="scm.sales.invoices"><Scm2990Shell><ScmSalesInvoiceNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-invoices/from-do" element={<ScmGuard area="scm.sales.invoices"><Scm2990Shell><ScmSalesInvoiceFromDo /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/sales-invoices/:id" element={<ScmGuard area="scm.sales.invoices" allowSales><Scm2990Shell><ScmSalesInvoiceDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/delivery-returns" element={<DeliveryReturnsGuard><Scm2990Shell><ScmDeliveryReturns /></Scm2990Shell></DeliveryReturnsGuard>} />
        <Route path="/scm/delivery-returns/new" element={<DeliveryReturnsGuard><Scm2990Shell><ScmDeliveryReturnNew /></Scm2990Shell></DeliveryReturnsGuard>} />
        <Route path="/scm/delivery-returns/from-do" element={<DeliveryReturnsGuard><Scm2990Shell><ScmDeliveryReturnFromDo /></Scm2990Shell></DeliveryReturnsGuard>} />
        <Route path="/scm/delivery-returns/:id" element={<DeliveryReturnsGuard><Scm2990Shell><ScmDeliveryReturnDetail /></Scm2990Shell></DeliveryReturnsGuard>} />
        <Route path="/scm/consignment-orders" element={<ScmGuard area="scm.consignment.orders"><Scm2990Shell><ScmConsignmentOrders /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-orders/new" element={<ScmGuard area="scm.consignment.orders"><Scm2990Shell><ScmConsignmentOrderNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-orders/:docNo" element={<ScmGuard area="scm.consignment.orders"><Scm2990Shell><ScmConsignmentOrderDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-notes" element={<ScmGuard area="scm.consignment.notes"><Scm2990Shell><ScmConsignmentNotes /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-notes/new" element={<ScmGuard area="scm.consignment.notes"><Scm2990Shell><ScmConsignmentNoteNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-notes/from-order" element={<ScmGuard area="scm.consignment.notes"><Scm2990Shell><ScmConsignmentNoteFromOrder /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-notes/:id" element={<ScmGuard area="scm.consignment.notes"><Scm2990Shell><ScmConsignmentNoteDetail /></Scm2990Shell></ScmGuard>} />
        {/* Consignment Returns (DR-clone) + Purchase Consignment Orders (PO-clone),
            vendored 2990 pages wrapped in <Scm2990Shell>. Literal segments
            (/new, /from-note) precede /:id so they match first. */}
        <Route path="/scm/consignment-returns" element={<ScmGuard area="scm.consignment.returns"><Scm2990Shell><ScmConsignmentReturns /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-returns/new" element={<ScmGuard area="scm.consignment.returns"><Scm2990Shell><ScmConsignmentReturnNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-returns/from-note" element={<ScmGuard area="scm.consignment.returns"><Scm2990Shell><ScmConsignmentReturnFromNote /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/consignment-returns/:id" element={<ScmGuard area="scm.consignment.returns"><Scm2990Shell><ScmConsignmentReturnDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-orders" element={<ScmGuard area="scm.consignment.po_orders"><Scm2990Shell><ScmPurchaseConsignmentOrders /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-orders/new" element={<ScmGuard area="scm.consignment.po_orders"><Scm2990Shell><ScmPurchaseConsignmentOrderNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-orders/:id" element={<ScmGuard area="scm.consignment.po_orders"><Scm2990Shell><ScmPurchaseConsignmentOrderDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-receives" element={<ScmGuard area="scm.consignment.po_receives"><Scm2990Shell><ScmPurchaseConsignmentReceives /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-receives/new" element={<ScmGuard area="scm.consignment.po_receives"><Scm2990Shell><ScmPurchaseConsignmentReceiveNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-receives/from-pc-order" element={<ScmGuard area="scm.consignment.po_receives"><Scm2990Shell><ScmPurchaseConsignmentReceiveFromOrder /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-receives/:id" element={<ScmGuard area="scm.consignment.po_receives"><Scm2990Shell><ScmPurchaseConsignmentReceiveDetail /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-returns" element={<ScmGuard area="scm.consignment.po_returns"><Scm2990Shell><ScmPurchaseConsignmentReturns /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-returns/new" element={<ScmGuard area="scm.consignment.po_returns"><Scm2990Shell><ScmPurchaseConsignmentReturnNew /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-returns/from-receive" element={<ScmGuard area="scm.consignment.po_returns"><Scm2990Shell><ScmPurchaseConsignmentReturnFromReceive /></Scm2990Shell></ScmGuard>} />
        <Route path="/scm/purchase-consignment-returns/:id" element={<ScmGuard area="scm.consignment.po_returns"><Scm2990Shell><ScmPurchaseConsignmentReturnDetail /></Scm2990Shell></ScmGuard>} />
        {/* Maintenance — no standalone vendored page; the vendored Products page
            hosts the Maintenance tab. The "Maintenance" nav item resolves here. */}
        <Route path="/scm/maintenance" element={<ScmGuard area="scm.procurement.products"><Scm2990Shell><ScmProducts /></Scm2990Shell></ScmGuard>} />
        {/* Inbox — the mobile bottom-nav Inbox tab + the desktop bell's
            "view all" land here. Reuses the shared NotificationsProvider
            feed. Gated on projects.read (same gate as the bell + the mobile
            menu's Inbox card). */}
        <Route
          path="/notifications"
          element={
            <Guard perm="projects.read">
              <Notifications />
            </Guard>
          }
        />
        {/* Legacy /roles → Team page's Roles tab */}
        <Route
          path="/roles"
          element={<Navigate to="/team?tab=roles" replace />}
        />
        <Route path="/profile" element={<Profile />} />
        {/* URL standardisation, step 1 (owner 2026-07 "整個讓系統更加
            standardise"): make reasonable-but-wrong path guesses resolve
            instead of 404-ing — chiefly a missing or spurious `/scm` prefix.
            Purely additive: nothing is renamed or removed, and each alias
            grants no access of its own since the destination route's guard
            still runs. See lib/routeAliases.ts for why no path is renamed. */}
        {ROUTE_ALIASES.map((a) => (
          <Route key={a.from} path={a.from} element={<AliasRedirect to={a.to} />} />
        ))}
        <Route path="*" element={<Forbidden kind="not-found" />} />
        </Routes>
        </ContsModuleGate>
        </Suspense>
        </RouteCrashBoundary>
  );
}
