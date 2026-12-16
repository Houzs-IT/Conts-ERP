/**
 * Phone photos redrawn smaller before they are sent: a claim for several POs takes up to twenty receipts (chew, 16 Dec
 * 2026), which at full size pass the 25 MB one claim can carry. A PDF, a small photo, and one the browser cannot read go
 * up as they are.
 */

/** Long edge in pixels: the small print on a receipt stays readable, at about 500 KB a photo. */
const EDGE = 2000;
const SMALL_ENOUGH_BYTES = 1_000_000;

async function smallerPhoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size <= SMALL_ENOUGH_BYTES) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, EDGE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>(ok => canvas.toBlob(ok, 'image/jpeg', 0.82));
    return blob && blob.size < file.size ? new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

/** One after another: a phone's memory never holds twenty full-size photos at once. */
export async function smallerPhotos(files: readonly File[]): Promise<File[]> {
  const out: File[] = [];
  for (const f of files) out.push(await smallerPhoto(f));
  return out;
}
