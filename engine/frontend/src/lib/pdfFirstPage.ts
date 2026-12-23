import { useEffect, useState } from "react";

const LONGEST_SIDE_PX = 420;

export async function pdfFirstPageImage(url: string): Promise<string> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  try {
    const page = await doc.getPage(1);
    const fullSize = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: LONGEST_SIDE_PX / Math.max(fullSize.width, fullSize.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) throw new Error("no canvas");
    canvasContext.fillStyle = "#FFFFFF";
    canvasContext.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext, viewport }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    await doc.destroy();
  }
}

export function useFilePicture(url: string | null, contentType: string): string | null {
  const isPdf = contentType.includes("pdf");
  const [drawn, setDrawn] = useState<{ url: string; picture: string } | null>(null);
  useEffect(() => {
    if (!url || !isPdf) return;
    let isLive = true;
    pdfFirstPageImage(url)
      .then((picture) => { if (isLive) setDrawn({ url, picture }); })
      .catch((error: unknown) => { console.error("[pdf] first page could not be drawn:", error); });
    return () => { isLive = false; };
  }, [url, isPdf]);
  if (contentType.startsWith("image/")) return url;
  return drawn && drawn.url === url ? drawn.picture : null;
}
