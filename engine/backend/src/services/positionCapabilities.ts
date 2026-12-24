export interface PositionCapabilityDef {
  key: string;
  label: string;
  group: string;
  description: string;
}

export const POSITION_CAPABILITY_DEFS: readonly PositionCapabilityDef[] = [
  {
    key: "scm.do.load",
    label: "Load",
    group: "Delivery",
    description:
      "Mark a delivery order LOADED at the warehouse (pre-ship — no stock movement, no customer email).",
  },
  {
    key: "scm.do.dispatch",
    label: "Dispatch",
    group: "Delivery",
    description:
      "Send a delivery order out. Stock is deducted at this step; the customer email follows the global mail switch (currently off).",
  },
  {
    key: "scm.do.revert",
    label: "Revert dispatch",
    group: "Delivery",
    description:
      "Exception power: pull a wrongly dispatched order back to LOADED — stock returns, fully audited.",
  },
  {
    key: "scm.invoice.issue",
    label: "Issue invoices",
    group: "Finance",
    description: "Create sales invoices from delivery orders (DO → SI).",
  },
] as const;

const VALID_KEYS: ReadonlySet<string> = new Set(
  POSITION_CAPABILITY_DEFS.map((d) => d.key),
);

export function isValidPositionCapability(key: string): boolean {
  return VALID_KEYS.has(key);
}

/** The caller shape the gate reads — structurally satisfied by AuthUser.
 *  Absent fields deny, never grant. */
export interface PositionCapabilityCaller {
  permissions?: ReadonlyArray<string>;
  permissions_set?: ReadonlySet<string>;
  position_capabilities?: ReadonlyArray<string> | null;
}

export function hasPositionCapability(
  user: PositionCapabilityCaller | null | undefined,
  key: string,
): boolean {
  if (!user) return false;
  if (!isValidPositionCapability(key)) return false;
  if (user.permissions_set?.has("*") || user.permissions?.includes("*")) return true;
  return (user.position_capabilities ?? []).includes(key);
}
