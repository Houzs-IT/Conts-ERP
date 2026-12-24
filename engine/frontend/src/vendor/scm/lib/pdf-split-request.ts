import { authedFetch } from './authed-fetch';
import { fileToBase64 } from './payment-voucher-queries';

const bytesOf = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
};

export async function splitPdfPages(file: File): Promise<File[]> {
  const { pages } = await authedFetch<{ pages: string[] }>('/payment-vouchers/split-pdf', {
    method: 'POST', body: JSON.stringify({ dataBase64: await fileToBase64(file) }),
  });
  const base = file.name.replace(/\.pdf$/i, '');
  return pages.map((p, i) => new File([bytesOf(p)], `${base} p${i + 1}.pdf`, { type: 'application/pdf' }));
}
