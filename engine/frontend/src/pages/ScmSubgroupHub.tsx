import { useNavigate } from "react-router-dom";
import { PageHeader } from "../components/Layout";
import { NAV_TABS, type NavTab } from "../components/Sidebar";
import { HubGrid, type HubCard } from "../components/HubGrid";
import { useAuth } from "../auth/AuthContext";

const CARD_DESCRIPTIONS: Record<string, string> = {
  "/scm/sales-orders":     "Customer orders — draft to delivered.",
  "/scm/delivery-orders":  "Dispatch and delivery tracking.",
  "/scm/sales-invoices":   "Billing issued after delivery.",
  "/scm/delivery-returns": "Returned goods and credit notes.",

  "/scm/consignment-orders":            "Stock sent out on consignment terms.",
  "/scm/consignment-notes":             "Delivery notes against consignment orders.",
  "/scm/consignment-returns":           "Consigned stock returned to base.",
  "/scm/purchase-consignment-orders":   "Stock received in on consignment terms.",
  "/scm/purchase-consignment-receives": "Consigned stock coming in from suppliers.",
  "/scm/purchase-consignment-returns":  "Consigned stock returned to supplier.",

  "/scm/products":          "SKU master, categories, product models.",
  "/scm/suppliers":         "Vendor directory and contact details.",
  "/scm/mrp":               "Material requirements and stock status.",
  "/scm/hinlim-stock":      "Hin Lim stock and PO qty, view only.",
  "/scm/purchase-orders":   "Orders raised to suppliers.",
  "/scm/grns":              "Goods received against a purchase order.",
  "/scm/purchase-invoices": "Supplier invoices to pay.",
  "/scm/purchase-returns":  "Stock returned to supplier.",

  "/scm/delivery-planning":         "Route planning and dispatch board.",
  "/scm/fleet":                     "Drivers, helpers, and lorries.",
  "/scm/lorry-capacity":            "Available capacity by lorry.",
  "/scm/delivery-planning-regions": "Delivery region maintenance.",

  "/scm/warehouses":         "Location master.",
  "/scm/inventory":          "Stock on hand by SKU and warehouse.",
  "/scm/stock-adjustments":  "Manual stock corrections.",
  "/scm/stock-transfers":    "Stock moved between warehouses.",
  "/scm/stock-takes":        "Physical count sessions.",

  "/scm/accounting":  "SCM-scoped GL and journals.",
  "/scm/outstanding": "Receivables and payables ageing.",
};

export function ScmSubgroupHub({
  groupId,
  description,
}: {
  groupId: string;
  description: string;
}) {
  const navigate = useNavigate();
  const { can, pageAccess } = useAuth();

  const visible = (t: NavTab): boolean => {
    if (t.perm && !can(t.perm)) return false;
    if (t.anyPerm || t.anyAccess) {
      const permOk = t.anyPerm ? t.anyPerm.some((p) => can(p)) : false;
      const accessOk = t.anyAccess
        ? t.anyAccess.some((k) => pageAccess(k) !== "none")
        : false;
      if (!permOk && !accessOk) return false;
    }
    if (t.hidePerm && can(t.hidePerm)) return false;
    if (t.pageAccess && pageAccess(t.pageAccess) === "none") return false;
    if (t.pageAccessFull && pageAccess(t.pageAccessFull) !== "full") return false;
    return true;
  };

  const findGroup = (tabs: readonly NavTab[]): NavTab | undefined => {
    for (const t of tabs) {
      if (t.groupId === groupId) return t;
      const hit = t.children && findGroup(t.children);
      if (hit) return hit;
    }
    return undefined;
  };
  const group = findGroup(NAV_TABS);
  const openable = (tabs: readonly NavTab[]): NavTab[] =>
    tabs.filter(visible).flatMap((k) => (k.to ? [k] : openable(k.children ?? [])));
  const kids = openable(group?.children ?? []);

  if (!group) {
    return (
      <div>
        <PageHeader
          eyebrow="Operations · Supply Chain"
          title="Not found"
          description="This section doesn't exist."
        />
      </div>
    );
  }

  const cards: HubCard[] = kids
    .filter((k): k is NavTab & { to: string } => Boolean(k.to))
    .map((k) => ({
      key: k.to,
      label: k.label,
      description: CARD_DESCRIPTIONS[k.to],
      icon: k.icon,
      onClick: () => navigate(k.to),
    }));

  return (
    <div>
      <PageHeader
        eyebrow={`Operations · Supply chain · ${group.label}`}
        title={group.label}
        description={description}
      />
      {cards.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-8 text-center text-[12px] text-ink-muted shadow-stone">
          You cannot open {group.label}. Ask your manager or an administrator for access.
        </div>
      ) : (
        <HubGrid cards={cards} />
      )}
    </div>
  );
}
