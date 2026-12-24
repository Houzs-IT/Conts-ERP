export function addReceipts(current: readonly File[], picked: readonly File[], max: number): { files: File[]; refused: boolean } {
  const all = [...current, ...picked];
  return { files: all.slice(0, Math.max(max, current.length)), refused: all.length > max };
}

export const removeReceipt = (current: readonly File[], index: number): File[] => current.filter((_, position) => position !== index);
