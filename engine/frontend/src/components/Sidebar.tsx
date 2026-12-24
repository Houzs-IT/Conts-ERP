import { contsNavOnly } from "../conts/navOnly";
import { NavLink, useLocation } from "react-router-dom";
import { markWorkspaceOpenIntent } from "../lib/workspaceTabs";

function markOpenIntentOnPlainClick(e: { button?: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): void {
  if ((e.button ?? 0) === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    markWorkspaceOpenIntent();
  }
}

import {
  ClipboardList,
  Factory,
  Zap,
  Settings as SettingsIcon,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
  Users,
  LogOut,
  Calendar,
  DollarSign,
  Wrench,
  FolderKanban,
  ShieldCheck,
  Activity,
  RefreshCw,
  Bot,
  Boxes,
  Package,
  Truck,
  PackageCheck,
  ReceiptText,
  Wallet,
  Undo2,
  Warehouse,
  ArrowLeftRight,
  SlidersHorizontal,
  ClipboardCheck,
  ListChecks,
  ShoppingCart,
  Send,
  RotateCcw,
  Sofa,
  Calculator,
  BookOpen,
  AlertCircle,
  Handshake,
  FileText,
  CornerUpLeft,
  HandCoins,
  PackageOpen,
  Reply,
  Mail,
  Network,
  Building2,
  LayoutDashboard,
  BarChart3,
  Map,
  MapPinned,
  Megaphone,
  History,
  Wand2,
  CalendarOff,
  type LucideIcon, Landmark, CreditCard, Banknote, Receipt } from "lucide-react";
import { cn } from "../lib/utils";
import { booleanRecordPreference, useIdentityPreference } from "../hooks/useIdentityPreference";
import { useAuth } from "../auth/AuthContext";
import type { CapabilityKey } from "../auth/capabilities";
import { makeNavFilter } from "./navFilter";
import { CompanyMark } from "./CompanyMark";
import { PresencePanel } from "./PresencePanel";
import { GlobalSearchTrigger } from "./GlobalSearch";
import { NotificationBell } from "./NotificationBell";
import {
  useApprovalBadgeCounts,
  type ApprovalBadgeSource,
} from "../hooks/useAmendmentApprovals";

function prefetchRoute(href: string): void {
  void import("../lib/prefetch-routes").then((m) => m.prefetchRoute(href)).catch(() => {});
}

interface Props {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

export interface NavTab {
  section?: "workspace" | "operations" | "system";
  to?: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  perm?: string;
  anyPerm?: string[];
  anyAccess?: string[];
  hidePerm?: string;
  pageAccess?: string;
  pageAccessFull?: string;
  requireFinanceViewer?: boolean;
  requireFairReport?: boolean;
  /** Sales-access model (code-keyed off org fields — auth/salesAccess.ts):
   *  hide this entry from ALL Sales-department users, INCLUDING the Sales
   *  Director (owner rule 2026-07 — Delivery Returns is off for the whole Sales
   *  cohort, director too). Non-sales staff are unaffected. Only Delivery
   *  Returns gets this treatment; every other sales-restricted item stays
   *  director-visible. */
  hideForSales?: boolean;
  showForSales?: boolean;
  showForSalesDirector?: boolean;
  showForDirector?: boolean;
  /** Sales-access model (owner rule 2026-07): HIDE this entry from a
   *  NON-director Sales user (auth/salesAccess.isSalesNonDirector). Keyed off
   *  the org chart in code, NOT the config matrix — so a rep sees exactly the
   *  owner-approved cut regardless of their page-access grants. Used to trim the
   *  Supply Chain nav down to Sales-Orders-only and to drop the Service-Cases
   *  board / metrics / maintenance leaves for reps. Sales Directors + office are
   *  UNAFFECTED (they keep the broad view). Checked before the show-bypasses. */
  hideForSalesRep?: boolean;
  showForSalesRep?: boolean;
  badge?: ApprovalBadgeSource;
  /** Hide this entry unless the server resolved this capability to true on
   *  /auth/me. Checked before every `showFor*` bypass, so a show-flag cannot
   *  re-open it. The backend is still the control — this only avoids offering a
   *  tap that 403s. Preferred over a position-name list: the answer is decided
   *  once, server-side, and cannot drift from the gate it describes. */
  requireCapability?: CapabilityKey;
  salesRepOnly?: boolean;
  salesRepTo?: string;
  children?: NavTab[];
  groupId?: string;
}

export const ALL_NAV_TABS: NavTab[] = [
  {
    section: "workspace",
    to: "/",
    label: "Overview",
    icon: LayoutDashboard,
    end: true,
  },
  {
    section: "workspace",
    to: "/scm/sales-orders",
    label: "Sales orders",
    icon: ShoppingCart,
    anyPerm: ["*", "scm.access"],
    anyAccess: ["scm.sales.orders"],
    showForSalesRep: true,
  },

  {
    section: "operations",
    label: "Service cases",
    icon: Zap,
    groupId: "service",
    to: "/assr?view=hub",
    anyPerm: ["service_cases.read"],
    showForSales: true,
    salesRepTo: "/my-cases",
    children: [
      {
        to: "/assr?view=cases",
        label: "Service cases",
        icon: ClipboardList,
        perm: "service_cases.read",
        pageAccess: "service_cases.cases",
        hideForSalesRep: true,
        showForDirector: true,
      },
      {
        to: "/assr?view=metrics",
        label: "Quality metrics",
        icon: ShieldCheck,
        perm: "service_cases.read",
        pageAccess: "service_cases.metrics",
        hideForSalesRep: true,
      },
      {
        to: "/assr?view=settings",
        label: "Service maintenance",
        icon: Wrench,
        perm: "service_cases.manage",
        hideForSalesRep: true,
      },
      {
        to: "/my-cases",
        label: "My cases",
        icon: ClipboardCheck,
        perm: "service_cases.read",
        showForSales: true,
      },
    ],
  },

  {
    section: "operations",
    label: "Projects",
    icon: FolderKanban,
    groupId: "projects",
    to: "/projects?view=hub",
    anyAccess: ["projects", "projects.list"],
    children: [
      {
        to: "/renovation/projects",
        label: "Projects",
        icon: ClipboardList,
        pageAccess: "projects.list",
      },
      {
        to: "/renovation/calendar",
        label: "Calendar",
        icon: Calendar,
        pageAccess: "projects.list",
      },
      {
        to: "/renovation/defects",
        label: "Defects",
        icon: ClipboardCheck,
        pageAccess: "projects.list",
      },
      {
        to: "/renovation/handover-checklists",
        label: "Handover checklists",
        icon: ListChecks,
        pageAccess: "projects.list",
      },
      {
        to: "/projects?view=finances",
        label: "Finances",
        icon: DollarSign,
        pageAccess: "projects.finances",
        requireFinanceViewer: true,
      },
      {
        to: "/projects?view=maintenance",
        label: "Project maintenance",
        icon: Wrench,
        pageAccessFull: "projects.maintenance",
      },
    ],
  },

  {
    section: "operations",
    label: "Supply chain",
    icon: Boxes,
    groupId: "scm",
    to: "/scm",
    anyPerm: ["*", "scm.access"],
    anyAccess: [
      "scm",
      "scm.sales",
      "scm.procurement",
      "scm.consignment",
      "scm.transportation",
      "scm.warehouse",
      "scm.finance",
    ],
    showForSalesRep: true,
    salesRepTo: "/scm/sales-orders",
    children: [
      {
        to: "/scm/sales-orders",
        label: "Sales orders",
        icon: ShoppingCart,
        salesRepOnly: true,
      },
      {
        to: "/scm/amendments",
        label: "VO",
        icon: History,
        salesRepOnly: true,
      },
      {
        to: "/scm/delivery-orders",
        label: "Delivery orders",
        icon: Send,
        salesRepOnly: true,
      },
      {
        to: "/scm/sales-invoices",
        label: "Sales invoices",
        icon: FileText,
        salesRepOnly: true,
      },
      {
        hideForSalesRep: true,
        label: "Sales order",
        icon: ShoppingCart,
        groupId: "scm-sales",
        to: "/scm/sales-order",
        anyPerm: ["*", "scm.access"],
        anyAccess: ["scm.sales", "scm.sales.orders", "scm.sales.delivery", "scm.sales.invoices", "scm.sales.returns", "scm.sales.quotations", "scm.sales.packages", "scm.sales.amendments"],
        children: [
          { to: "/scm/sales-orders", label: "Sales orders", icon: ShoppingCart, anyPerm: ["*", "scm.access"], anyAccess: ["scm.sales.orders"] },
          { to: "/scm/renovation/packages", label: "Packages", icon: Package, anyPerm: ["*", "scm.access"], anyAccess: ["scm.sales.packages"], hideForSalesRep: true },
          { to: "/scm/renovation/quotations", label: "Quotations", icon: FileText, anyPerm: ["*", "scm.access"], anyAccess: ["scm.sales.quotations"], hideForSalesRep: true },
          { to: "/scm/amendments", label: "VO", icon: History, anyPerm: ["*", "scm.access", "scm.amendment.create", "scm.amendment.supplier_confirm", "scm.amendment.approve_so", "scm.amendment.approve_po", "scm.so_cancel.approve_l1", "scm.so_cancel.approve_l2"], anyAccess: ["scm.sales.amendments"], hideForSalesRep: true, badge: "amendment-approvals" },
          { to: "/scm/delivery-orders", label: "Delivery orders", icon: Send, anyPerm: ["*", "scm.access"], anyAccess: ["scm.sales.delivery"], hideForSalesRep: true },
          { to: "/scm/sales-invoices", label: "Sales invoices", icon: FileText, anyPerm: ["*", "scm.access"], anyAccess: ["scm.sales.invoices"], hideForSalesRep: true },
          { to: "/scm/delivery-returns", label: "Delivery returns", icon: RotateCcw, anyPerm: ["*", "scm.access"], anyAccess: ["scm.sales.returns"], hideForSales: true },
        ],
      },
      {
        hideForSalesRep: true,
        label: "Consignment",
        icon: Handshake,
        groupId: "scm-consignment",
        to: "/scm/consignment",
        anyPerm: ["*", "scm.access"],
        anyAccess: ["scm.consignment", "scm.consignment.orders", "scm.consignment.notes", "scm.consignment.returns", "scm.consignment.po_orders", "scm.consignment.po_receives", "scm.consignment.po_returns"],
        children: [
          { to: "/scm/consignment-orders", label: "Consignment order", icon: Handshake, anyPerm: ["*", "scm.access"], anyAccess: ["scm.consignment.orders"] },
          { to: "/scm/consignment-notes", label: "Consignment note", icon: FileText, anyPerm: ["*", "scm.access"], anyAccess: ["scm.consignment.notes"] },
          { to: "/scm/consignment-returns", label: "Consignment return", icon: CornerUpLeft, anyPerm: ["*", "scm.access"], anyAccess: ["scm.consignment.returns"] },
          { to: "/scm/purchase-consignment-orders", label: "Purchase consignment order", icon: HandCoins, anyPerm: ["*", "scm.access"], anyAccess: ["scm.consignment.po_orders"] },
          { to: "/scm/purchase-consignment-receives", label: "Purchase consignment receive", icon: PackageOpen, anyPerm: ["*", "scm.access"], anyAccess: ["scm.consignment.po_receives"] },
          { to: "/scm/purchase-consignment-returns", label: "Purchase consignment return", icon: Reply, anyPerm: ["*", "scm.access"], anyAccess: ["scm.consignment.po_returns"] },
        ],
      },
      {
        hideForSalesRep: true,
        label: "Procurement",
        icon: Package,
        groupId: "scm-procurement",
        to: "/scm/procurement",
        anyPerm: ["*", "scm.access"],
        anyAccess: ["scm.procurement", "scm.procurement.products", "scm.procurement.suppliers", "scm.procurement.mrp", "scm.procurement.hinlim_stock", "scm.procurement.po", "scm.procurement.grn", "scm.procurement.pi", "scm.procurement.pr"],
        children: [
          { to: "/scm/products", label: "Products & maintenance", icon: Sofa, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.products"], hideForSalesRep: true },
          { to: "/scm/suppliers", label: "Suppliers", icon: Truck, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.suppliers"], hideForSalesRep: true },
          { to: "/scm/mrp", label: "MRP · stock status", icon: Calculator, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.mrp"], hideForSalesRep: true },
          { to: "/scm/hinlim-stock", label: "Hinlim stock status", icon: Boxes, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.hinlim_stock"], hideForSalesRep: true },
          { to: "/scm/purchase-orders", label: "Purchase orders", icon: ClipboardList, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.po"], hideForSalesRep: true },
          { to: "/scm/po-amendments", label: "PO amendments", icon: History, anyPerm: ["*", "scm.access", "scm.po_amendment.create", "scm.po_amendment.approve"], anyAccess: ["scm.procurement.po"], hideForSalesRep: true, badge: "po-amendment-approvals" },
          { to: "/scm/cancel-requests", label: "Cancellation requests", icon: ClipboardCheck, anyPerm: ["*", "scm.access", "scm.so_cancel.approve_l1", "scm.so_cancel.approve_l2"], anyAccess: ["scm.procurement.po", "scm.sales.orders"], hideForSalesRep: true },
          { to: "/scm/grns", label: "Goods receipt", icon: PackageCheck, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.grn"], hideForSalesRep: true },
          { to: "/scm/purchase-invoices", label: "Purchase invoices", icon: ReceiptText, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.pi"], hideForSalesRep: true },
          { to: "/scm/purchase-returns", label: "Purchase returns", icon: Undo2, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.pr"], hideForSalesRep: true },
        ],
      },
      {
        label: "Production",
        icon: Factory,
        groupId: "scm-production",
        to: "/scm/production-orders",
        anyPerm: ["*", "scm.access"],
        anyAccess: ["scm.procurement.production"],
        hideForSalesRep: true,
        children: [
          { to: "/scm/production-orders", label: "Production orders", icon: ClipboardList, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.production"], hideForSalesRep: true },
          { to: "/scm/sku-composition", label: "SKU composition", icon: ClipboardList, anyPerm: ["*", "scm.access"], anyAccess: ["scm.procurement.production"], hideForSalesRep: true },
        ],
      },
      {
        hideForSalesRep: true,
        label: "Transportation",
        icon: Truck,
        groupId: "scm-transportation",
        to: "/scm/transportation",
        anyPerm: ["*", "scm.access"],
        anyAccess: ["scm.transportation", "scm.transportation.drivers"],
        children: [
          { to: "/scm/delivery-planning", label: "Delivery planning", icon: Send, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
          { to: "/scm/dp-orders", label: "DP orders", icon: ClipboardList, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
          { to: "/scm/auto-schedule", label: "Delivery date arrangement", icon: Wand2, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
          { to: "/scm/trips", label: "Delivery time arrangement", icon: Send, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
          { to: "/scm/fleet-day", label: "Last mile delivery", icon: MapPinned, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
          { to: "/scm/lorry-capacity", label: "Lorry capacity", icon: BarChart3, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
          { to: "/scm/driver-leave", label: "Crew leave", icon: CalendarOff, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
          {
            label: "Maintenance", icon: SlidersHorizontal, groupId: "scm-transportation-maintenance",
            to: "/scm/delivery-maintenance",
            anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true,
            children: [
              { to: "/scm/delivery-maintenance", label: "Coverage & fleet", icon: Map, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
              { to: "/scm/delivery-zones", label: "Delivery zones", icon: MapPinned, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
              { to: "/scm/delivery-rate-cards", label: "Carriers & rates", icon: Handshake, anyPerm: ["*", "scm.access"], anyAccess: ["scm.transportation.drivers"], hideForSalesRep: true },
              /* Fleet Health joined Maintenance 2026-08-02 (owner: "你把 Fleet
                 Health 加进去 Maintenance 的地方"). It keeps its OWN gate —
                 `fleet.read`, not the scm.transportation.drivers area key the
                 three rows above share — because compliance and workshop spend
                 are read by people who do not dispatch. A row's gate travels
                 with the row, not with the group it is filed under. */
              { to: "/fleet-health", label: "Fleet health", icon: Wrench, perm: "fleet.read", hideForSalesRep: true },
            ],
          },
        ],
      },
      {
        hideForSalesRep: true,
        label: "Warehouse",
        icon: Warehouse,
        groupId: "scm-warehouse",
        to: "/scm/warehouse",
        anyPerm: ["*", "scm.access"],
        anyAccess: ["scm.warehouse", "scm.warehouse.inventory", "scm.warehouse.adjustments", "scm.warehouse.transfers", "scm.warehouse.stock_take"],
        children: [
          { to: "/scm/loading-list", label: "Loading list", icon: ClipboardList, anyPerm: ["*", "scm.access"], anyAccess: ["scm.warehouse.inventory"], hideForSalesRep: true },
          { to: "/scm/warehouses", label: "Warehouses", icon: Warehouse, anyPerm: ["*", "scm.access"], anyAccess: ["scm.warehouse.inventory"], hideForSalesRep: true },
          { to: "/scm/warehouses/racks", label: "Racks & bins", icon: Boxes, anyPerm: ["*", "scm.access"], anyAccess: ["scm.warehouse.inventory"], hideForSalesRep: true },
          { to: "/scm/inventory", label: "Inventory", icon: Package, anyPerm: ["*", "scm.access"], anyAccess: ["scm.warehouse.inventory"], hideForSalesRep: true },
          { to: "/scm/stock-adjustments", label: "Adjustments", icon: SlidersHorizontal, anyPerm: ["*", "scm.access"], anyAccess: ["scm.warehouse.adjustments"], hideForSalesRep: true },
          { to: "/scm/stock-transfers", label: "Transfers", icon: ArrowLeftRight, anyPerm: ["*", "scm.access"], anyAccess: ["scm.warehouse.transfers"], hideForSalesRep: true },
          { to: "/scm/stock-takes", label: "Stock take", icon: ClipboardCheck, anyPerm: ["*", "scm.access"], anyAccess: ["scm.warehouse.stock_take"], hideForSalesRep: true },
        ],
      },
    ],
  },

  // ── Finance — LIFTED OUT of Supply Chain (owner 2026-07-18: "finance and HR
  // is not under supply chain"). Nothing about the gate changed: the group keeps
  // the SAME anyPerm / anyAccess / hideForSalesRep it carried as an SCM child,
  // and every child keeps its own key and its URL. Only its position in the tree
  // moved, so no route and no bookmark changes.
  //
  // WHY THIS DOES NOT WIDEN ACCESS (the thing a lift like this silently breaks):
  // a hidden parent drops its whole subtree UNMAPPED (navFilter.filterTab), so
  // as a child this group was gated on parent AND self. Removing the parent's
  // half is only safe because the parent's condition was IMPLIED by this one:
  //   · anyPerm was IDENTICAL on both (["*", "scm.access"]).
  //   · page-access is hierarchical (services/pageAccess.ts: a parent at "none"
  //     denies every child), so scm.finance.accounting / .outstanding can only be
  //     non-none when scm.finance AND scm — BOTH listed in the old parent's
  //     anyAccess — are non-none too.
  // So every user who passes this group's own gate already passed Supply Chain's.
  // Nobody gains a row. Do not add an anyAccess key here that is not a descendant
  // of `scm`, or that reasoning stops holding.
  {
    section: "operations",
    hideForSalesRep: true,
    label: "Finance",
    icon: BookOpen,
    groupId: "scm-finance",
    to: "/scm/finance",
    anyPerm: ["*", "scm.access"],
    anyAccess: ["scm.finance", "scm.finance.accounting", "scm.finance.outstanding"],
    children: [
      { to: "/scm/finance", end: true, label: "To do", icon: ListChecks, badge: "finance-todo", anyPerm: ["*", "scm.access", "scm.payment_voucher.create", "scm.payment_voucher.write", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
      {
        label: "Money in",
        icon: HandCoins,
        groupId: "scm-finance-in",
        children: [
          { to: "/scm/official-receipts", label: "Official receipts", icon: Receipt, anyPerm: ["*", "scm.access", "scm.payment_voucher.post", "scm.sales_order.write"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/deposit-invoices", label: "Deposit invoices", icon: Receipt, anyPerm: ["*", "scm.access", "scm.payment_voucher.post", "scm.sales_order.write"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/receipts", label: "Receipts", icon: SettingsIcon, anyPerm: ["*", "scm.access", "scm.payment_voucher.create"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/party-ledger?kind=debtor", label: "Customer ledger", icon: SettingsIcon, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/debtors", label: "Debtors", icon: SettingsIcon, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/einvoice", label: "E-invoice", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/commission", label: "Commission", icon: HandCoins, anyPerm: ["*"] },
          { to: "/scm/reno-projects", label: "Renovation projects", icon: AlertCircle, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"], badge: "reno-cost-alerts" },
          { to: "/scm/rental-unit-costs", label: "Rental unit costs", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/department-spend", label: "Spending by department", icon: FileText, anyPerm: ["*", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/maintenance-spend", label: "Maintenance spend", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.create", "scm.payment_voucher.write"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/other-debtors", label: "Other debtors", icon: SettingsIcon, anyPerm: ["*", "scm.access", "scm.payment_voucher.create"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/outstanding", label: "Outstanding", icon: AlertCircle, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.outstanding"] },
          { to: "/scm/unbilled-deliveries", label: "Not yet billed", icon: HandCoins, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.outstanding"] },
          { to: "/scm/credit-notes", label: "Credit / debit notes", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.create"], anyAccess: ["scm.finance.accounting"] },
        ],
      },
      {
        label: "Money out",
        icon: Wallet,
        groupId: "scm-finance-out",
        children: [
          { to: "/scm/payment-vouchers", label: "Payment vouchers", icon: Wallet, anyPerm: ["*", "scm.access", "scm.payment_voucher.create", "scm.payment_voucher.write", "scm.payment_voucher.post", "scm.payment_voucher.cancel"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/payment-listing", label: "Payment listing", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.create", "scm.payment_voucher.write", "scm.payment_voucher.post", "scm.payment_voucher.cancel"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/ap-invoices", label: "AP invoices", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.create"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/payment-requests", label: "Payment requests", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.create", "scm.payment_voucher.write"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/staff-banks", label: "Staff bank details", icon: FileText, anyPerm: ["*", "scm.payment_voucher.approve"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/staff-emails", label: "Staff emails", icon: FileText, anyPerm: ["*", "scm.payment_voucher.approve"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/petty-cash", label: "Petty cash", icon: Wallet, anyPerm: ["*", "scm.access", "scm.payment_voucher.create", "scm.payment_voucher.write"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/limit-requests", label: "Limit requests", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.create", "scm.project_limit.approve"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/party-ledger?kind=creditor", label: "Supplier ledger", icon: FileText, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
        ],
      },
      {
        label: "Bank & cards",
        icon: Landmark,
        groupId: "scm-finance-bank",
        children: [
          { to: "/scm/daily-bank", label: "Daily bank", icon: Landmark, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/merchant-recon", label: "Merchant recon", icon: CreditCard, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/bank-recon", label: "Bank recon", icon: Banknote, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/unmatched-payments", label: "Unmatched payments", icon: AlertCircle, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
        ],
      },
      {
        label: "Books",
        icon: BookOpen,
        groupId: "scm-finance-books",
        children: [
          { to: "/scm/accounting?tab=je", label: "Journal entries", icon: BookOpen, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=gl", label: "General ledger", icon: FileText, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=tb", label: "Trial balance", icon: Receipt, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=close", label: "Month-end", icon: History, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=check", label: "Self-check", icon: ClipboardCheck, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
        ],
      },
      {
        label: "Reports",
        icon: BarChart3,
        groupId: "scm-finance-reports",
        children: [
          { to: "/scm/accounting?tab=pnl", label: "P&L", icon: BarChart3, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=bs", label: "Balance sheet", icon: LayoutDashboard, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=rp", label: "Cash flow", icon: Banknote, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=ar", label: "AR aging", icon: HandCoins, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=ap", label: "AP aging", icon: Wallet, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=corrections", label: "Corrections", icon: History, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=collection", label: "Collection", icon: HandCoins, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=charges", label: "Merchant charges", icon: CreditCard, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=performance", label: "Performance P&L", icon: BarChart3, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/reports/fair-report", label: "Sales report", icon: BarChart3, requireFairReport: true, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance", "scm.finance.accounting", "scm.finance.outstanding", "projects.finances"] },
        ],
      },
      {
        label: "Forecasting",
        icon: BarChart3,
        groupId: "scm-finance-forecast",
        children: [
          { to: "/scm/forecast", label: "Forecast P&L", icon: BarChart3, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/finance-dashboard", label: "Dashboard", icon: LayoutDashboard, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
        ],
      },
      {
        label: "Setup",
        icon: SettingsIcon,
        groupId: "scm-finance-setup",
        children: [
          { to: "/scm/finance/rules", label: "To do rules", icon: ListChecks, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/chart-of-accounts", label: "Chart of accounts", icon: SettingsIcon, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/accounting?tab=groups", label: "Item groups", icon: SettingsIcon, anyPerm: ["*", "scm.access"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/settlement-setup", label: "Recon setup", icon: SettingsIcon, anyPerm: ["*", "scm.access", "scm.payment_voucher.post"], anyAccess: ["scm.finance.accounting"] },
          { to: "/scm/currencies", label: "Currencies", icon: DollarSign, anyPerm: ["*", "scm.currency.manage"] },
        ],
      },
    ],
  },

  {
    section: "operations",
    hideForSalesRep: true,
    label: "HR",
    icon: Users,
    groupId: "scm-hr",
    to: "/scm/hr/commission",
    // FLAT keys only, deliberately no `scm.access` and no `anyAccess`: HR has
    // no L2 page-access area, and /commission returns every colleague's pay.
    // Riding the SCM umbrella here is exactly the mistake scm/index.ts warns
    // about ("READ-ONLY IS NOT THE SAME AS SAFE").
    //
    // These are the two ENTRY keys. HR has four in total — scm.hr.close and
    // scm.hr.reopen gate the payout approval actions and are checked on the
    // Commission page itself (per-button), not here: they grant an action
    // inside the module, never admittance to it. Neither is usable without
    // scm.hr.read anyway, since the API refuses to show the period first.
    anyPerm: ["*", "scm.hr.read", "scm.hr.manage"],
    children: [
      { to: "/scm/hr/commission", label: "Commission", icon: DollarSign, anyPerm: ["*", "scm.hr.read", "scm.hr.manage"] },
      { to: "/scm/hr/settings", label: "HR settings", icon: SlidersHorizontal, anyPerm: ["*", "scm.hr.manage"] },
    ],
  },

  {
    section: "operations",
    to: "/mail-center",
    label: "Mail center",
    icon: Mail,
    anyPerm: ["mail_center.read"],
    badge: "mail-waiting",
  },

  {
    section: "operations",
    to: "/announcements",
    label: "Announcements",
    icon: Megaphone,
  },

  {
    section: "system",
    label: "Team",
    icon: Users,
    groupId: "team",
    to: "/team?tab=hub",
    anyPerm: ["users.read", "roles.read"],
    pageAccess: "team",
    showForSalesDirector: true,
    children: [
      { to: "/team?tab=directory", label: "Directory", icon: Users, perm: "users.read", pageAccess: "team", showForSalesDirector: true },
      { to: "/team?tab=orgchart2", label: "Org chart", icon: Network, perm: "users.read", pageAccess: "team", showForSalesDirector: true },
      { to: "/team?tab=departments2", label: "Departments", icon: Building2, perm: "users.read", pageAccess: "team" },
      { to: "/team?tab=mail2", label: "Mailboxes", icon: Mail, perm: "mail_center.manage", pageAccess: "team" },
      { to: "/team?tab=permissions", label: "Roles & permissions", icon: ShieldCheck, perm: "roles.read", pageAccess: "team" },
    ],
  },
  {
    section: "system",
    to: "/system-health",
    label: "System health",
    icon: Activity,
    pageAccess: "system_health",
  },
  {
    section: "system",
    to: "/change-log",
    label: "Change log",
    icon: History,
    anyPerm: ["*", "scm.changelog.read", "settings.manage"],
  },
  {
    section: "system",
    to: "/assistant",
    label: "Assistant",
    icon: Bot,
    requireCapability: "org.assistant.use",
  },
  {
    section: "system",
    to: "/agents",
    label: "Agent console",
    icon: Bot,
    anyPerm: ["*"],
  },
  {
    section: "system",
    to: "/settings",
    label: "Settings",
    icon: SettingsIcon,
    perm: "settings.manage",
  },
];

export const NAV_TABS: NavTab[] = contsNavOnly(ALL_NAV_TABS);

const GROUP_SIBLINGS: Record<string, string[]> = (() => {
  const m: Record<string, string[]> = {};
  const walk = (tabs: NavTab[]) => {
    const ids = tabs.filter((t) => t.children?.length && t.groupId).map((t) => t.groupId!);
    for (const t of tabs) {
      if (t.children?.length) {
        if (t.groupId) m[t.groupId] = ids.filter((g) => g !== t.groupId);
        walk(t.children);
      }
    }
  };
  walk(NAV_TABS);
  return m;
})();

const SECTION_LABELS: Record<NonNullable<NavTab["section"]>, string> = {
  workspace: "Workspace",
  operations: "Operations",
  system: "System",
};
const SECTION_ORDER = ["workspace", "operations", "system"] as const;

export function Sidebar({ collapsed, onToggle, mobileOpen, onMobileClose }: Props) {
  const { user, can, pageAccess, logout } = useAuth();
  const badgeCounts = useApprovalBadgeCounts();
  const location = useLocation();
  const effectiveCollapsed = collapsed;

  const [groupExpanded, setGroupExpanded] = useIdentityPreference(
    "sidebar:groups:v2-accordion",
    {},
    booleanRecordPreference,
  );
  function isGroupOpen(id: string, active: boolean): boolean {
    const v = groupExpanded[id];
    return v === undefined ? active : v;
  }
  function toggleGroup(id: string, active: boolean) {
    setGroupExpanded((prev) => {
      const cur = prev[id] === undefined ? active : prev[id];
      const willOpen = !cur;
      const next = { ...prev, [id]: willOpen };
      if (willOpen) for (const sib of GROUP_SIBLINGS[id] ?? []) next[sib] = false;
      return next;
    });
  }
  function openGroup(id: string) {
    setGroupExpanded((prev) => {
      const next = { ...prev, [id]: true };
      for (const sib of GROUP_SIBLINGS[id] ?? []) next[sib] = false;
      return next;
    });
  }

  function tabIsActive(to: string, end?: boolean): boolean {
    const [path, search] = to.split("?");
    if (end ? location.pathname !== path : !location.pathname.startsWith(path)) {
      if (location.pathname !== path) return false;
    }
    if (!search) return true;
    const wanted = new URLSearchParams(search);
    const have = new URLSearchParams(location.search);
    for (const [k, v] of wanted.entries()) {
      if (have.get(k) !== v) return false;
    }
    return true;
  }

  const filterTab = makeNavFilter({ user, can, pageAccess });

  const visibleTabs = NAV_TABS.map(filterTab).filter(
    (t): t is NavTab => t !== null,
  );

  function renderTab(tab: NavTab, depth = 0): React.ReactNode {
    const Icon = tab.icon;

    if (tab.children && tab.children.length > 0) {
      const gid = tab.groupId || tab.label;
      const headerTo = tab.to;
      const hasActiveDescendant = (n: NavTab): boolean =>
        (n.to ? tabIsActive(n.to, n.end) : false) ||
        (n.children?.some(hasActiveDescendant) ?? false);
      const selfActive = tab.to ? tabIsActive(tab.to, tab.end) : false;
      const headerActive = selfActive || tab.children.some(hasActiveDescendant);
      const open = isGroupOpen(gid, headerActive);
      if (collapsed) {
        return (
          <div key={gid}>
            {headerTo && (
              <NavLink
                to={headerTo}
                title={tab.label}
                onClick={markOpenIntentOnPlainClick}
                onMouseEnter={() => prefetchRoute(headerTo)}
                className={cn(
                  "group relative my-0.5 flex items-center justify-center rounded-md px-2 py-2 transition-all duration-150",
                  headerActive
                    ? "bg-sidebar-active text-sidebar-ink"
                    : "text-sidebar-ink-muted hover:bg-sidebar-hover hover:text-sidebar-ink",
                )}
              >
                <Icon size={15} strokeWidth={headerActive ? 2.4 : 2} className={headerActive ? "text-primary" : ""} />
              </NavLink>
            )}
            {tab.children.map((k) => renderTab(k, depth))}
          </div>
        );
      }
      const headerInner = (
        <>
          <Icon size={15} strokeWidth={headerActive ? 2.4 : 2} className={headerActive ? "text-primary" : ""} />
          <span className="flex-1">{tab.label}</span>
        </>
      );
      return (
        <div key={gid} className="my-0.5">
          <div
            className={cn(
              "group relative flex w-full items-center gap-3 rounded-md pl-3 pr-1.5 text-left text-[12.5px] font-medium transition-all duration-150",
              headerActive
                ? "text-sidebar-ink"
                : "text-sidebar-ink-muted hover:bg-sidebar-hover hover:text-sidebar-ink",
              tab.to && selfActive && "bg-sidebar-active shadow-[inset_0_0_0_1px_rgba(231,234,228,0.12)]",
            )}
          >
            {tab.to && selfActive && (
              <span className="absolute -left-[10px] top-2 bottom-2 w-[2px] rounded-r bg-primary" />
            )}
            {headerTo ? (
              <NavLink
                to={headerTo}
                onClick={(e) => {
                  markOpenIntentOnPlainClick(e);
                  openGroup(gid);
                }}
                onMouseEnter={() => prefetchRoute(headerTo)}
                className="flex min-w-0 flex-1 items-center gap-3 py-2"
              >
                {headerInner}
              </NavLink>
            ) : (
              <button
                onClick={() => toggleGroup(gid, headerActive)}
                className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left"
              >
                {headerInner}
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleGroup(gid, headerActive);
              }}
              className="hidden shrink-0 rounded p-1 text-sidebar-ink-muted transition-colors hover:text-sidebar-ink lg:inline-flex"
              aria-label={open ? "Collapse" : "Expand"}
            >
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          </div>
          <div
            className={cn(
              "ml-3 border-l border-sidebar-border pl-2",
              !open && "lg:hidden",
            )}
          >
            {tab.children.map((k) => renderTab(k, depth + 1))}
          </div>
        </div>
      );
    }

    if (!tab.to) return null;
    const to = tab.to;
    const active = tabIsActive(to, tab.end);
    return (
      <NavLink
        key={to}
        to={to}
        end={tab.end}
        onClick={markOpenIntentOnPlainClick}
        onMouseEnter={() => prefetchRoute(to)}
        title={
          tab.badge && badgeCounts[tab.badge] > 0
            ? `${tab.label} · ${badgeCounts[tab.badge]} ${tab.badge === "mail-waiting" ? "waiting for your reply" : "awaiting your approval"}`
            : collapsed
              ? tab.label
              : undefined
        }
        className={() =>
          cn(
            "group relative my-0.5 flex items-center gap-3 rounded-md px-3 py-2 text-[12.5px] font-medium transition-all duration-150",
            active
              ? "bg-sidebar-active text-sidebar-ink shadow-[inset_0_0_0_1px_rgba(231,234,228,0.12)]"
              : "text-sidebar-ink-muted hover:bg-sidebar-hover hover:text-sidebar-ink",
            collapsed && "mx-1 justify-center px-2"
          )
        }
      >
        {active && !collapsed && (
          <span className="absolute -left-[10px] top-2 bottom-2 w-[2px] rounded-r bg-primary" />
        )}
        <Icon
          size={15}
          strokeWidth={active ? 2.4 : 2}
          className={active ? "text-primary" : ""}
        />
        {!collapsed && <span className="flex-1">{tab.label}</span>}
        {tab.badge && badgeCounts[tab.badge] > 0 && (
          <span
            className={cn(
              "flex items-center justify-center rounded-full bg-err font-mono text-[9px] font-bold text-white shadow-sm",
              collapsed
                ? "absolute right-1 top-1 h-4 min-w-[16px] px-1"
                : "h-4 min-w-[18px] px-1"
            )}
          >
            {badgeCounts[tab.badge] > 99 ? "99+" : badgeCounts[tab.badge]}
          </span>
        )}
      </NavLink>
    );
  }

  return (
    <>
      {mobileOpen && (
        <button
          onClick={onMobileClose}
          aria-label="Close menu"
          className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-sm lg:hidden animate-fade-in"
        />
      )}

      <aside
        className={cn(
          "flex flex-col border-r border-sidebar-border bg-sidebar text-sidebar-ink transition-transform duration-200",
          "fixed inset-y-0 left-0 z-50 w-[88vw] max-w-[280px]",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          "lg:relative lg:max-w-none lg:translate-x-0 lg:transition-[width]",
          effectiveCollapsed ? "lg:w-16" : "lg:w-[232px]"
        )}
      >
      <div className="pointer-events-none absolute right-0 top-0 h-full w-px bg-gradient-to-b from-transparent via-accent/35 to-transparent" />

      <div
        className={cn(
          "relative flex h-20 items-center border-b border-sidebar-border",
          collapsed ? "justify-center" : "justify-between px-5"
        )}
      >
        {collapsed ? (
          <CompanyMark
            variant="mark"
            imgClassName="h-9 w-9 object-contain brightness-0 invert"
            uploadedImgClassName="h-9 w-9 object-contain"
            textClassName="text-[15px] font-bold tracking-wide text-sidebar-ink"
          />
        ) : (
          <CompanyMark
            variant="wordmark"
            imgClassName="h-10 w-auto max-w-[160px] object-contain brightness-0 invert"
            uploadedImgClassName="h-10 w-auto max-w-[160px] object-contain"
            textClassName="truncate text-[15px] font-bold tracking-tight text-sidebar-ink"
          />
        )}
        {!collapsed && (
          <button
            onClick={onToggle}
            className="hidden text-sidebar-ink-muted transition-colors hover:text-sidebar-ink lg:block"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose size={16} />
          </button>
        )}
        {onMobileClose && (
          <button
            onClick={onMobileClose}
            className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-sidebar-ink-muted transition-colors hover:text-sidebar-ink lg:hidden"
            aria-label="Close menu"
          >
            <PanelLeftClose size={18} />
          </button>
        )}
      </div>

      {!collapsed && (
        <button
          onClick={onToggle}
          className="absolute right-3 top-3 hidden text-sidebar-ink-muted hover:text-sidebar-ink"
          aria-label="Collapse sidebar"
        >
          <PanelLeftClose size={14} />
        </button>
      )}
      {collapsed && (
        <button
          onClick={onToggle}
          className="absolute right-2 top-2 hidden text-sidebar-ink-muted hover:text-sidebar-ink lg:block"
          aria-label="Expand sidebar"
        >
          <PanelLeftOpen size={14} />
        </button>
      )}

      <div
        className={cn(
          "border-b border-sidebar-border lg:hidden",
          collapsed ? "px-2 py-3" : "px-3 py-3"
        )}
      >
        <GlobalSearchTrigger collapsed={collapsed} />
      </div>

      <nav className="no-scrollbar flex-1 overflow-y-auto px-2 pb-4 pt-3">
        {SECTION_ORDER.map((sec) => {
          const items = visibleTabs.filter((t) => (t.section ?? "operations") === sec);
          if (items.length === 0) return null;
          return (
            <div key={sec} className={collapsed ? "" : "mb-1"}>
              {!collapsed && (
                <div className="px-3 pb-1 pt-3 font-mono text-[9.5px] font-bold uppercase tracking-brand text-sidebar-ink-muted">
                  {SECTION_LABELS[sec]}
                </div>
              )}
              {items.map((tab) => renderTab(tab))}
            </div>
          );
        })}
      </nav>

      {user && (
        <div
          className={cn(
            "border-t border-sidebar-border lg:hidden",
            collapsed ? "flex justify-center px-2 py-2" : "px-2 py-2"
          )}
        >
          <NotificationBell collapsed={collapsed} direction="up" align="start" />
        </div>
      )}

      {user && (
        <div className="lg:hidden">
          <PresencePanel collapsed={collapsed} />
        </div>
      )}

      {user && (
        <div className="border-t border-sidebar-border lg:hidden">
          {collapsed ? (
            <NavLink
              to="/profile"
              className="flex h-12 w-full items-center justify-center text-sidebar-ink-muted transition-colors hover:bg-sidebar-hover hover:text-accent"
              aria-label="Profile"
              title={`${user.name || user.email} · Profile`}
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sidebar-active text-[9px] font-bold uppercase text-accent-bright">
                {(user.name || user.email).slice(0, 2).toUpperCase()}
              </span>
            </NavLink>
          ) : (
            <div className="flex items-center gap-2.5 px-5 py-3.5">
              <NavLink
                to="/profile"
                className="group flex min-w-0 flex-1 items-center gap-2.5"
                title="Open profile"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sidebar-active text-[10px] font-bold uppercase text-accent-bright shadow-[inset_0_0_0_1px_rgba(161,106,46,0.25)] group-hover:bg-accent group-hover:text-white">
                  {(user.name || user.email).slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-semibold text-sidebar-ink group-hover:text-accent">
                    {user.name || user.email.split("@")[0]}
                  </div>
                  <div className="truncate text-[10px] text-sidebar-ink-muted">
                    {user.role_name}
                  </div>
                </div>
              </NavLink>
              <button
                onClick={() => logout()}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-sidebar-ink-muted transition-colors hover:bg-sidebar-hover hover:text-accent"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={14} />
              </button>
            </div>
          )}
        </div>
      )}
      </aside>
    </>
  );
}
