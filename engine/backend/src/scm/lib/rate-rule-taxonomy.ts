export const DISPATCHABLE_JOB_TYPES = [
  'DELIVERY', 'PICKUP', 'SERVICE', 'SETUP', 'DISMANTLE', 'SUPPLIER_PICKUP', 'INSPECTION',
  'TRANSFER', 'LORRY_SERVICE',
] as const;
export type DispatchableJobType = (typeof DISPATCHABLE_JOB_TYPES)[number];

export const NON_BILLABLE_JOB_TYPES = ['LORRY_SERVICE'] as const;

export const RATE_RULE_TYPES = [
  'POSITIONAL_TIER', 'OVERAGE', 'SOFA_BRACKET',
  'OUTSTATION', 'OUTSTATION_TRIP',
  'SETUP', 'DISMANTLE',
  'SERVICE', 'PICKUP', 'INSPECTION', 'SUPPLIER_PICKUP', 'TRANSFER',
  'DISPOSE',
] as const;
export type RateRuleType = (typeof RATE_RULE_TYPES)[number];

export const RATE_RULE_CATEGORIES = ['DELIVERY', 'SITE_WORK', 'SERVICE_CALL', 'OUTSTATION'] as const;
export type RateRuleCategory = (typeof RATE_RULE_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<RateRuleCategory, string> = {
  DELIVERY: 'Delivery',
  SITE_WORK: 'Setup & dismantle',
  SERVICE_CALL: 'Service calls',
  OUTSTATION: 'Outstation',
};

export const CATEGORY_HINT: Record<RateRuleCategory, string> = {
  DELIVERY: 'What it costs to deliver the goods — priced by position, with sofas on their own bracket.',
  SITE_WORK: 'Work done at the address, charged per occurrence.',
  SERVICE_CALL: 'A trip made for a reason other than delivering an order.',
  OUTSTATION: 'Distance surcharges by destination zone. Per order, per trip, or both.',
};

export const RULE_CATEGORY: Record<RateRuleType, RateRuleCategory> = {
  POSITIONAL_TIER: 'DELIVERY',
  OVERAGE: 'DELIVERY',
  SOFA_BRACKET: 'DELIVERY',
  DISPOSE: 'DELIVERY',
  SETUP: 'SITE_WORK',
  DISMANTLE: 'SITE_WORK',
  SERVICE: 'SERVICE_CALL',
  PICKUP: 'SERVICE_CALL',
  INSPECTION: 'SERVICE_CALL',
  SUPPLIER_PICKUP: 'SERVICE_CALL',
  TRANSFER: 'SERVICE_CALL',
  OUTSTATION: 'OUTSTATION',
  OUTSTATION_TRIP: 'OUTSTATION',
};

export const RULE_LABEL: Record<RateRuleType, string> = {
  POSITIONAL_TIER: 'Positional tier',
  OVERAGE: 'Cap overage',
  SOFA_BRACKET: 'Sofa bracket',
  DISPOSE: 'Dispose',
  SETUP: 'Setup',
  DISMANTLE: 'Dismantle',
  SERVICE: 'Service',
  PICKUP: 'Pickup',
  INSPECTION: 'Inspection',
  SUPPLIER_PICKUP: 'Supplier pickup',
  TRANSFER: 'Transfer',
  OUTSTATION: 'Outstation zone (per order)',
  OUTSTATION_TRIP: 'Outstation trip (fixed, per trip)',
};

export const RULE_JOB_TYPE: Record<RateRuleType, string | null> = {
  POSITIONAL_TIER: 'DELIVERY',
  OVERAGE: 'DELIVERY',
  SOFA_BRACKET: 'DELIVERY',
  DISPOSE: null,
  SETUP: 'SETUP',
  DISMANTLE: 'DISMANTLE',
  SERVICE: 'SERVICE',
  PICKUP: 'PICKUP',
  INSPECTION: 'INSPECTION',
  SUPPLIER_PICKUP: 'SUPPLIER_PICKUP',
  TRANSFER: 'TRANSFER',
  OUTSTATION: null,
  OUTSTATION_TRIP: null,
};

export function rulesByCategory(): Array<{ category: RateRuleCategory; types: RateRuleType[] }> {
  return RATE_RULE_CATEGORIES.map((category) => ({
    category,
    types: RATE_RULE_TYPES.filter((t) => RULE_CATEGORY[t] === category),
  }));
}

export function pricedJobTypes(): string[] {
  return [...new Set(Object.values(RULE_JOB_TYPE).filter((v): v is string => v !== null))];
}
