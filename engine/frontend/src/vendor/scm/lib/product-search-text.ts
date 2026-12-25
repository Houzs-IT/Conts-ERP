const PASTED_WHITESPACE = /[\s ​﻿]+/g;

export function cleanPastedSearchText(pastedText: string): string {
  return pastedText.replace(PASTED_WHITESPACE, ' ').trim();
}

const comparable = (text: string | null | undefined): string => cleanPastedSearchText(text ?? '').toUpperCase();

export function exactProductMatch<P extends { code: string; name: string }>(products: readonly P[], searchText: string): P | null {
  const wanted = comparable(searchText);
  if (!wanted) return null;
  const matches = products.filter((product) => comparable(product.code) === wanted || comparable(product.name) === wanted);
  return matches.length === 1 ? matches[0] ?? null : null;
}
