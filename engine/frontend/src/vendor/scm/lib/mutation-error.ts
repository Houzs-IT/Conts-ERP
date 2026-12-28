import { serviceNotify } from './dialog-service';

export const writeFailed = (err: unknown): void => {
  void serviceNotify({
    title: 'That change was not saved',
    body: err instanceof Error ? err.message : 'Something went wrong. Please try again.',
    tone: 'error',
  });
};

export const writeFailedAs = (title: string) => (err: unknown): void => {
  void serviceNotify({
    title,
    body: err instanceof Error ? err.message : 'Something went wrong. Please try again.',
    tone: 'error',
  });
};

export type InBandFailure = {
  movementErrors?: string[] | null;
  cancelErrors?: string[] | null;
  reversalErrors?: string[] | null;
  settleErrors?: string[] | null;
  paymentErrors?: string[] | null;
  recountError?: string | null;
};

export const reportInBandFailure = (
  title: string,
  res: InBandFailure | undefined | void,
): void => {
  const errs = [
    ...(res?.movementErrors ?? []),
    ...(res?.cancelErrors ?? []),
    ...(res?.reversalErrors ?? []),
  ];
  if (errs.length) {
    writeFailedAs(title)(new Error(
      `${errs.join('\n')}\n\n` +
      'The document is saved. Stock was NOT adjusted for this change — tell IT so the ledger can be repaired.',
    ));
  }
  if (res?.paymentErrors?.length) {
    writeFailedAs('Order saved, but a payment was not recorded')(new Error(
      `${res.paymentErrors.join('\n')}\n\nThe order itself is saved. Do not create it again.`,
    ));
  }
  if (res?.settleErrors?.length) {
    writeFailedAs('Saved, but some money steps did not finish')(new Error(
      `${res.settleErrors.join('\n')}\n\nNothing was lost: press the same button again and it finishes these steps without repeating the rest.`,
    ));
  }
  if (res?.recountError) {
    writeFailedAs('Saved, but the purchase order received qty was not updated')(new Error(
      `${res.recountError}\n\nThe receipt is saved. The PO may still show these goods as outstanding. Tell IT so it can be recounted.`,
    ));
  }
};
