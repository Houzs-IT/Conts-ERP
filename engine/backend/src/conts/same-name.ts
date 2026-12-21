// Conts only (not part of Houzs's code): one way to tell whether two names are the same person or company.
const lettersOf = (v: string) => v.replace(/[^\p{L}]/gu, '').toUpperCase();
/** Two names alike but for case, spaces and punctuation. */
export const sameName = (a: string, b: string): boolean => lettersOf(a) === lettersOf(b);
