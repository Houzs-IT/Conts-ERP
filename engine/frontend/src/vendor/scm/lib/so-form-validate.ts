import { ADDRESS_LINE_1_LABEL } from '../../../lib/addressLineCopy';

export interface SoFormError {
  title: string;
  body?: string;
}

export const soErrorText = (e: SoFormError): string =>
  e.body ? `${e.title} ${e.body}` : e.title;

export interface SoDateGuardInput {
  processingDate: string;
  deliveryDate: string;
  today: string;
  requireDatesTogether?: boolean;
  originalProcessingDate?: string;
  originalDeliveryDate?: string;
  /**
   * Remove-Processing-Date gate (Owner 2026-07-09, port of 2990 #717) — false
   * when the caller LACKS `scm.so.remove_processing_date`. Clearing a set
   * Processing Date pulls the SO back out of the Proceed lane, so the server
   * 403s a non-holder; this turns that raw code into a plain sentence BEFORE
   * the request goes out.
   *
   * Defaults to TRUE (permissive): a create form has no original date, so the
   * rule can't fire, and any surface that forgets to pass it simply degrades to
   * the server's 403 rather than wrongly blocking a holder.
   */
  canRemoveProcessingDate?: boolean;
}

const unchanged = (v: string, original: string | undefined): boolean =>
  v !== "" && original != null && v === original.trim();

export function soDateGuardError(i: SoDateGuardInput): SoFormError | null {
  const p = i.processingDate.trim();
  const d = i.deliveryDate.trim();
  const hasP = p !== "";
  const hasD = d !== "";
  if (
    !hasP &&
    (i.originalProcessingDate ?? "").trim() !== "" &&
    !(i.canRemoveProcessingDate ?? true)
  ) {
    return {
      title: "Only a Super Admin can remove the Processing Date.",
      body: "Removing it pulls the order back out of Proceed — ask a Super Admin to do it.",
    };
  }
  if ((i.requireDatesTogether ?? true) && hasP !== hasD) {
    return {
      title: "Processing Date and Delivery Date must be set together.",
      body:
        "Either fill in BOTH dates, or leave BOTH empty — partial dates cause scheduling issues.",
    };
  }
  if (hasP && p < i.today && !unchanged(p, i.originalProcessingDate)) {
    return { title: "Processing Date cannot be in the past — pick today or a future date." };
  }
  if (hasD && d < i.today && !unchanged(d, i.originalDeliveryDate)) {
    return { title: "Delivery Date cannot be in the past — pick today or a future date." };
  }
  if (hasP && hasD && p > d) {
    return { title: "Processing Date cannot be later than the Delivery Date." };
  }
  return null;
}

/* NO SLIP GUARD LIVES HERE ANY MORE (Owner 2026-08-13) — "其实 SalesOrder
   所有的付款都不强制 ... 如果是 manually 填写的话,基本上不需要强求." A payment
   slip is OPTIONAL on every SO surface, so `soSliplessPaymentError` is gone
   rather than kept as a guard that always passes.

   What replaced it is NOT another guard: it is the requirement that every
   amount-bearing row is actually POSTED. The rule this file used to enforce
   only existed because both surfaces' post-create writers SKIPPED a slip-less
   row, so refusing the save was the only thing standing between a cashier and
   a payment that silently never booked. Both writers now post on AMOUNT alone
   (`recordNewPayments` on mobile, `flushPaymentDrafts` on desktop), which is
   what makes dropping the guard safe. `so-slip-optional-contract.test.ts`
   pins that pairing on both surfaces — if a writer ever goes back to
   filtering on the slip, that is the money bug returning, not a style change. */

export const LOCATION_REQUIRED_COMPANY_CODES: readonly string[] = ["HOUZS"];

export function companyRequiresStockLocation(
  companyCode: string | null | undefined,
): boolean {
  const code = (companyCode ?? "").trim().toUpperCase();
  if (!code) return false;
  return LOCATION_REQUIRED_COMPANY_CODES.includes(code);
}

export interface SoLocationGuardInput {
  companyCode: string | null | undefined;
  salesLocation: string;
  state: string;
  mappingsLoaded?: boolean;
  asDraft?: boolean;
  isEdit?: boolean;
}

export function soStockLocationError(i: SoLocationGuardInput): SoFormError | null {
  if (i.asDraft || i.isEdit) return null;
  if (i.mappingsLoaded === false) return null;
  if (!companyRequiresStockLocation(i.companyCode)) return null;
  if (i.salesLocation.trim() !== "") return null;

  const state = i.state.trim();
  if (!state) {
    return {
      title: "Pick the delivery State before creating this order.",
      body:
        "The State decides which warehouse the order ships from, and an order with no " +
        "warehouse cannot be created. Fill in the delivery address, then try again.",
    };
  }
  return {
    title: `${state} has no warehouse mapped, so this order has no stock location.`,
    body: "Ask an administrator to map that State to a warehouse, then try again.",
  };
}

export interface SoRequiredFieldsInput {
  customerName: string;
  phone: string;
  hasNamedLine: boolean;
  asDraft: boolean;
  hasVenue: boolean;
  hasSalesperson: boolean;
  location: SoLocationGuardInput;
}

export function soRequiredFieldErrors(i: SoRequiredFieldsInput): string[] {
  const missing: string[] = [];
  if (!i.customerName.trim()) missing.push("Customer name");
  if (!i.phone.trim()) missing.push("Phone number");
  if (!i.hasNamedLine) missing.push("At least one line item with a product");
  if (!i.asDraft) {
    if (!i.hasVenue) missing.push("Venue");
    if (!i.hasSalesperson) missing.push("Salesperson");
    const l = i.location;
    const locationRequired =
      !l.asDraft && !l.isEdit && l.mappingsLoaded !== false &&
      companyRequiresStockLocation(l.companyCode);
    if (locationRequired && l.salesLocation.trim() === "" && l.state.trim() === "") {
      missing.push("Delivery State (it sets the shipping warehouse)");
    }
  }
  return missing;
}

export interface SoProceedingAddressInput {
  processingDate: string;
  customerName: string;
  fillAddressLater: boolean;
  address1: string;
  postcode: string;
  deliveryDate: string;
}

export function soProceedingAddressErrors(i: SoProceedingAddressInput): string[] {
  if (!i.processingDate.trim()) return [];
  const missing: string[] = [];
  if (!i.customerName.trim()) missing.push("customer name");
  if (i.fillAddressLater || !i.address1.trim()) missing.push(ADDRESS_LINE_1_LABEL.toLowerCase());
  if (i.fillAddressLater || !i.postcode.trim()) missing.push("postcode");
  if (!i.deliveryDate.trim()) missing.push("delivery date");
  return missing;
}

export function soRequiredFieldsMessage(missing: string[], proceeding: string[]): SoFormError {
  const all = [...missing, ...proceeding];
  if (all.length === 1 && proceeding.length === 0) {
    return { title: `${all[0]} is required.` };
  }
  const body = `Still missing: ${all.join(", ")}.`;
  if (missing.length === 0) {
    return {
      title: "A Processing Date means this order is proceeding, so it needs a delivery address.",
      body,
    };
  }
  return {
    title: "Fill in the required fields before creating this order.",
    body: proceeding.length > 0
      ? `${body}\n\nThe address fields are required because a Processing Date is set — this order is proceeding.`
      : body,
  };
}
