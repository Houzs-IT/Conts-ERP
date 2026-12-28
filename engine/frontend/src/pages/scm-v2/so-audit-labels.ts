import type { AuditLabelDictionary } from '../../components/audit/audit-labels';

/* Each action reads as the rest of a sentence after the person's name (components/audit/audit-labels.ts). */
const ACTIONS: Record<string, string> = {
  CREATE:         'created this order',
  UPDATE_DETAILS: 'changed the details',
  UPDATE_STATUS:  'changed the status',
  ADD_LINE:       'added a line',
  UPDATE_LINE:    'changed a line',
  DELETE_LINE:    'removed a line',
  ADD_PAYMENT:    'added a payment',
  UPDATE_PAYMENT: 'changed a payment',
  DELETE_PAYMENT: 'removed a payment',
  turned_into_contract: 'turned it into a renovation contract',
  VO_CREATE:      'made a VO',
  VO_STATUS:      "changed a VO's status",
  VO_APPLY:       'applied a VO to this order',
  CREDIT_CONTRACT: 'credited part of the contract',
};

const FIELDS: Record<string, string> = {
  debtorCode: 'Customer code', debtorName: 'Customer', agent: 'Salesperson',
  phone: 'Phone', email: 'Email', soDate: 'SO date', status: 'Status',
  paymentMethod: 'Payment method', depositSen: 'Deposit',
  processingDate: 'Processing date', customerSoNo: 'Ref No.',
  customerPo: 'Customer PO', customerState: 'State',
  customerDeliveryDate: 'Delivery Date', city: 'City', postcode: 'Postcode',
  buildingType: 'Building type', address1: 'Address 1', address2: 'Address 2',
  address3: 'Address 3', address4: 'Address 4', note: 'Note',
  remark2: 'Remark 2', remark3: 'Remark 3', remark4: 'Remark 4',
  itemCode: 'Item', itemGroup: 'Group', description: 'Description',
  description2: 'Description 2', uom: 'UOM', qty: 'Qty',
  unitPriceSen: 'Unit price', discountSen: 'Discount',
  unitCostSen: 'Unit cost', totalSen: 'Line total',
  lineCount: 'Lines', localTotalSen: 'Total', cancelled: 'Cancelled',
  remark: 'Remark', salespersonId: 'Salesperson', customerType: 'Customer type',
  collaboratorStaffIds: 'Shared with',
  emergencyContactName: 'Emergency name', emergencyContactPhone: 'Emergency phone',
  emergencyContactRelationship: 'Emergency relationship',
  targetDate: 'Target date', branding: 'Branding', venue: 'Venue', venueId: 'Venue (master)',
  salesLocation: 'Sales location', ref: 'Ref No.', poDocNo: 'PO doc no',
  amendDateFromCustomer: 'Amend date (customer)', amendedDeliveryDate: 'Amended delivery date',
  amendReason: 'Amend reason', deliveryState: 'Delivery region',
  possessionDate: 'Possession date', houseType: 'House type',
  replacementDisposal: 'Replacement / disposal', referral: 'Referral',
  amountSen: 'Amount', paidAt: 'Paid on', method: 'Method',
  merchantProvider: 'Bank', installmentMonths: 'Installment months',
  onlineType: 'Online type', approvalCode: 'Approval code',
  stockStatus: 'Stock status', photoAdded: 'Photo added', photoRemoved: 'Photo removed',
  photosCleaned: 'Photos removed', tbcVariants: 'Variants updated', sofaBuild: 'Sofa build',
  pwpCode: 'PWP code', pwpRewardsReverted: 'PWP rewards reverted', pwpCodesDeleted: 'PWP codes deleted',
  slipKey: 'Payment proof',
};

export const SO_AUDIT_MONEY_FIELDS = new Set([
  'unitPriceSen', 'discountSen', 'totalSen', 'depositSen',
  'localTotalSen', 'unitCostSen', 'amountSen',
]);

export const SO_AUDIT_LABELS: AuditLabelDictionary = {
  actions: ACTIONS,
  fields: FIELDS,
  moneyFields: SO_AUDIT_MONEY_FIELDS,
};
