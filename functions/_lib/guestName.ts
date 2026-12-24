const PLACEHOLDER_NAMES = new Set(['请设置姓名', '請設置姓名', 'please set your name']);

export function realNamePart(v: string | null | undefined): string {
  const s = (v ?? '').trim();
  return PLACEHOLDER_NAMES.has(s.toLowerCase()) ? '' : s;
}
