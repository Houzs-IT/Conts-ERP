import { CONTS_ADDRESS_LINE_CAP } from '../conts/flowFlags';

export const ADDRESS_LINE_MAX = 40;

export const AC_DESC2_MAX = 100;

export function splitAddressAtLimit(text: string): { head: string; tail: string } {
  if (text.length <= ADDRESS_LINE_MAX) return { head: text, tail: '' };
  const cut = text.lastIndexOf(' ', ADDRESS_LINE_MAX);
  if (cut <= 0) return { head: text.slice(0, ADDRESS_LINE_MAX), tail: text.slice(ADDRESS_LINE_MAX) };
  return { head: text.slice(0, cut), tail: text.slice(cut + 1) };
}

export function onAddressPaste(
  e: { currentTarget: HTMLInputElement; clipboardData: DataTransfer; preventDefault: () => void },
  setLine: (v: string) => void,
  spill: { value: string; set: (v: string) => void } | null,
): void {
  const el = e.currentTarget;
  const pasted = e.clipboardData.getData('text').replace(/\s+/g, ' ');
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  const merged = el.value.slice(0, start) + pasted + el.value.slice(end);
  if (merged.length <= ADDRESS_LINE_MAX) return;
  e.preventDefault();
  if (!spill) { setLine(merged); return; }
  const { head, tail } = splitAddressAtLimit(merged);
  setLine(head);
  spill.set(`${tail} ${spill.value}`.trim());
}

export function addressLineProps(
  setLine: (v: string) => void,
  spill: { value: string; set: (v: string) => void } | null,
) {
  if (!CONTS_ADDRESS_LINE_CAP) return {};
  return {
    maxLength: ADDRESS_LINE_MAX,
    onPaste: (e: { currentTarget: HTMLInputElement; clipboardData: DataTransfer; preventDefault: () => void }) =>
      onAddressPaste(e, setLine, spill),
  };
}
