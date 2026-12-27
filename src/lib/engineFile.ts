/** A file the supply chain frame cannot save itself inside the phone app (SupplyChainEngine): saved from this page,
 *  whose downloads the phone app opens in the phone's own viewer. */
export function saveEngineFile(file: unknown, name: unknown, doc: Document = document): void {
  if (!(file instanceof Blob)) return;
  const url = URL.createObjectURL(file);
  const a = doc.createElement('a');
  a.href = url;
  a.download = typeof name === 'string' && name ? name : 'file';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const engineFileProblem = (problem: unknown): { title: string; body: string } => problem === 'print'
  ? { title: 'This screen cannot be printed on the phone', body: 'Use its PDF or Export button, or open it on a computer.' }
  : { title: 'This file could not be opened', body: 'Check your connection and try again.' };
