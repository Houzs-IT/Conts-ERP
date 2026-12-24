export type AmendmentType = 'PROCESSING' | 'DELIVERY_COMMERCIAL';

export type ResponsibleDept =
  | 'Production / Design'
  | 'Finance'
  | 'Sales Director'
  | 'Logistics'
  | 'Purchasing';

export type AmendmentFieldKind =
  | 'SPEC'
  | 'VARIANT'
  | 'QTY'
  | 'LINE'
  | 'PRICE'
  | 'COST'
  | 'DELIVERY'
  | 'SUPPLIER';

export type FieldRouting = {
  kind: AmendmentFieldKind;
  type: AmendmentType;
  department: ResponsibleDept;
};

const FIELD_ROUTING: Record<AmendmentFieldKind, { type: AmendmentType; department: ResponsibleDept }> = {
  SPEC:     { type: 'PROCESSING',          department: 'Production / Design' },
  VARIANT:  { type: 'PROCESSING',          department: 'Production / Design' },
  QTY:      { type: 'PROCESSING',          department: 'Production / Design' },
  LINE:     { type: 'PROCESSING',          department: 'Production / Design' },
  PRICE:    { type: 'DELIVERY_COMMERCIAL', department: 'Sales Director' },
  COST:     { type: 'DELIVERY_COMMERCIAL', department: 'Finance' },
  DELIVERY: { type: 'DELIVERY_COMMERCIAL', department: 'Logistics' },
  SUPPLIER: { type: 'DELIVERY_COMMERCIAL', department: 'Purchasing' },
};

export const FIELD_KIND_LABEL: Record<AmendmentFieldKind, string> = {
  SPEC: 'Spec / SKU',
  VARIANT: 'Colour / fabric',
  QTY: 'Quantity',
  LINE: 'Line',
  PRICE: 'Price',
  COST: 'Unit cost',
  DELIVERY: 'Delivery date',
  SUPPLIER: 'Supplier',
};

export const TYPE_LABEL: Record<AmendmentType, string> = {
  PROCESSING: 'Processing',
  DELIVERY_COMMERCIAL: 'Delivery / Commercial',
};

export const TYPE_RESPONSIBLE: Record<AmendmentType, string> = {
  PROCESSING: 'Production / Design',
  DELIVERY_COMMERCIAL: 'Purchasing / Logistics / Finance / Sales Director',
};

export const routeField = (kind: AmendmentFieldKind): FieldRouting => ({
  kind,
  ...FIELD_ROUTING[kind],
});

const LABEL_TO_KIND: Record<string, AmendmentFieldKind> = {
  spec: 'SPEC',
  sku: 'SPEC',
  'colour / fabric': 'VARIANT',
  colour: 'VARIANT',
  color: 'VARIANT',
  fabric: 'VARIANT',
  variant: 'VARIANT',
  variants: 'VARIANT',
  quantity: 'QTY',
  qty: 'QTY',
  line: 'LINE',
  'unit price': 'PRICE',
  'unit cost': 'COST',
  price: 'PRICE',
  cost: 'COST',
  'delivery date': 'DELIVERY',
  delivery: 'DELIVERY',
  supplier: 'SUPPLIER',
  notes: 'LINE',
};

export const fieldKindFromLabel = (label: string | null | undefined): AmendmentFieldKind | null => {
  if (label == null) return null;
  return LABEL_TO_KIND[String(label).trim().toLowerCase()] ?? null;
};

export type RoutingSummary = {
  types: AmendmentType[];
  isMixed: boolean;
  departments: Array<{ department: ResponsibleDept; kinds: AmendmentFieldKind[] }>;
};

const TYPE_ORDER: AmendmentType[] = ['PROCESSING', 'DELIVERY_COMMERCIAL'];

export const summariseRouting = (kinds: Array<AmendmentFieldKind | null | undefined>): RoutingSummary => {
  const clean = kinds.filter((k): k is AmendmentFieldKind => k != null);
  const typeSet = new Set<AmendmentType>();
  const deptOrder: ResponsibleDept[] = [];
  const deptKinds = new Map<ResponsibleDept, AmendmentFieldKind[]>();

  for (const k of clean) {
    const r = routeField(k);
    typeSet.add(r.type);
    if (!deptKinds.has(r.department)) {
      deptKinds.set(r.department, []);
      deptOrder.push(r.department);
    }
    const list = deptKinds.get(r.department)!;
    if (!list.includes(k)) list.push(k);
  }

  return {
    types: TYPE_ORDER.filter((t) => typeSet.has(t)),
    isMixed: typeSet.size > 1,
    departments: deptOrder.map((d) => ({ department: d, kinds: deptKinds.get(d)! })),
  };
};
