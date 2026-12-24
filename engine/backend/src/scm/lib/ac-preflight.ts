import type { SaveProblem } from '../shared/so-save-problems';
import {
  resolveAcAgent,
  KeylessLineError,
  SofaCollapseError,
  MissingLocationError,
  MissingAgentError,
  MissingSalesLocationError,
  MissingCreditorError,
  Desc2TooLongError,
  AcSoToPoAlignmentError,
} from '../../services/autocount-writeback';
import { ItemCodeError } from '../../services/autocount-item-code';
import { AcReadError } from './autocount-read';

export type AcDocKind =
  | 'sales order' | 'purchase order'
  | 'delivery order' | 'goods receipt' | 'invoice' | 'purchase invoice'
  | 'document';

export const AC_NOT_SENT = 'ac_not_sent';

export const AC_SENT_INCOMPLETE = 'ac_sent_incomplete';

export function acNotCarriedProblems(
  notCarried: readonly string[],
  docKind: AcDocKind = 'document',
): SaveProblem[] {
  return notCarried.map((what) => ({
    code: AC_SENT_INCOMPLETE,
    message:
      `Saved, and this ${docKind} IS in the accounts — but not all of it: ${what}. `
      + 'The document transferred; this is a field on it that did not.',
  }));
}

export const SALESPERSON_REQUIRED = 'salesperson_required';

export function acAgentIsSendable(
  agent: string | null | undefined,
  salespersonName: string | null = null,
): boolean {
  return resolveAcAgent(agent, salespersonName) !== null;
}

export function acAgentProblem(
  facts: {
    salespersonId: string | number | null | undefined;
    agent: string | null | undefined;
    salespersonName?: string | null;
  },
): SaveProblem | null {
  const linked = facts.salespersonId != null && String(facts.salespersonId).trim() !== '';
  if (linked) return null;
  if (acAgentIsSendable(facts.agent, facts.salespersonName ?? null)) return null;

  const placeholder = String(facts.agent ?? '').trim();
  return {
    code: SALESPERSON_REQUIRED,
    message: placeholder
      ? `"${placeholder}" is not a salesperson this order can be credited to — it is text, not a `
        + 'person on the team. Pick a salesperson from the Salesperson list, then save again.'
      : 'A salesperson must be assigned before this order can be confirmed.',
    field: 'Salesperson',
  };
}

export function acNotSentProblems(e: unknown, docKind: AcDocKind = 'document'): SaveProblem[] {
  const problem = (message: string, extra?: { line?: string; field?: string }): SaveProblem[] => [
    { code: AC_NOT_SENT, message, ...(extra ?? {}) },
  ];
  const saved = `Saved. This ${docKind} is in the ERP, but it has NOT reached the accounts`;

  if (e instanceof ItemCodeError) {
    return e.failures.map((f) => ({
      code: AC_NOT_SENT,
      line: f.erpItemCode,
      field: 'Supplier',
      message:
        `${saved}: the accounts hold more than one item under "${f.erpItemCode}", and this `
        + `${docKind}'s supplier owns none of them — so the accounts cannot tell which one you `
        + 'mean. Raise this order against the supplier the product is actually bought from, or '
        + 'ask for the duplicate AutoCount item to be retired. Until then the order stays in the '
        + 'ERP only.',
    }));
  }

  if (e instanceof MissingCreditorError) {
    return problem(
      `${saved}: this supplier has no AutoCount creditor code, and the accounts cannot file a `
      + 'purchase order against a supplier they do not hold. Ask accounts to give this supplier '
      + 'its creditor code, then re-raise the order.',
      { field: 'Supplier' },
    );
  }

  if (e instanceof MissingAgentError) {
    return problem(
      `${saved}: it names no salesperson the accounts recognise. Assign a salesperson on the `
      + 'order, then re-raise it.',
      { field: 'Salesperson' },
    );
  }

  if (e instanceof MissingLocationError || e instanceof MissingSalesLocationError) {
    return problem(
      `${saved}: at least one line has no warehouse, and the accounts refuse a line that does not `
      + 'say where the stock comes from. Set the delivery State (it decides the warehouse) or the '
      + 'warehouse on the line, then re-raise the order.',
      { field: 'Sales Location' },
    );
  }

  if (e instanceof Desc2TooLongError) {
    return problem(
      `${saved}: a line's Further Description is longer than the accounts can store, and cutting a `
      + 'specification short would send a wrong instruction rather than a short one. Shorten the '
      + 'description on that line, then re-raise the order.',
      { field: 'Further Description' },
    );
  }

  if (e instanceof SofaCollapseError) {
    return problem(
      `${saved}: the accounts hold a sofa build as ONE line, and this build cannot be folded into `
      + 'one without inventing text nobody chose. Ask for this build to be checked before it is '
      + 'billed.',
      { field: 'Sofa build' },
    );
  }

  if (e instanceof AcSoToPoAlignmentError) {
    return problem(
      `${saved}: it was raised from a sales order, and one of its sofa builds does not line up `
      + 'with how the accounts already hold that build — sending it would put the supplier cost '
      + 'on the wrong line. Ask for this build\'s line keys to be checked, then re-raise the '
      + 'order.',
      { field: 'Sofa build' },
    );
  }

  if (e instanceof KeylessLineError) {
    return problem(
      `${saved}: a line has no link back to the account book, and sending it would append a `
      + 'duplicate to the live ledger. Ask for this document\'s line keys to be backfilled.',
    );
  }

  if (e instanceof AcReadError) {
    return problem(
      `${saved}: the ERP could not finish reading this ${docKind} to send it. Nothing is lost — `
      + 'tell IT, and it can be re-sent once they have looked.',
    );
  }

  return [];
}
