import { useEffect, useState } from "react";

export type DeviceClass = "phone" | "tablet" | "dual" | "desktop";

export interface DeviceInfo {
  cls: DeviceClass;
  segments: { x: number; y: number; width: number; height: number }[];
  fold: "none" | "row" | "column";
}

const KEY = "tc_force_device";

export function forced(): DeviceClass | null {
  try {
    const q = new URLSearchParams(window.location.search).get("device");
    if (q && ["phone", "tablet", "dual", "desktop"].includes(q)) sessionStorage.setItem(KEY, q);
    if (q === "auto") sessionStorage.removeItem(KEY);
    return (sessionStorage.getItem(KEY) as DeviceClass | null) ?? null;
  } catch {
    return null;
  }
}

export function touch(): boolean {
  try {
    return matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  } catch {
    return false;
  }
}

/** Viewport Segments API (Chromium on Duo / Fold). Absent elsewhere → one segment. */
function segments(): DeviceInfo["segments"] {
  const v = (window as unknown as { viewport?: { segments?: DOMRect[] } }).viewport;
  const s = v?.segments;
  if (s && s.length > 1) return s.map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
  return [{ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }];
}

export function readDevice(): DeviceInfo {
  const segs = segments();
  const fold: DeviceInfo["fold"] = segs.length < 2 ? "none" : segs[0].y === segs[1].y ? "row" : "column";
  const f = forced();
  if (f) return { cls: f, segments: segs, fold };
  if (segs.length > 1) return { cls: "dual", segments: segs, fold };
  const w = window.innerWidth;
  if (w < 600) return { cls: "phone", segments: segs, fold };
  if (!touch()) return { cls: "desktop", segments: segs, fold };
  return { cls: w < 600 ? "phone" : w < 1200 ? "tablet" : "desktop", segments: segs, fold };
}

export function useDevice(): DeviceInfo {
  const [d, setD] = useState<DeviceInfo>(() =>
    typeof window === "undefined" ? { cls: "desktop", segments: [], fold: "none" } : readDevice(),
  );
  useEffect(() => {
    const update = () => setD(readDevice());
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    const v = (window as unknown as { viewport?: EventTarget }).viewport;
    v?.addEventListener?.("segmentschange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      v?.removeEventListener?.("segmentschange", update);
    };
  }, []);
  return d;
}

export function useIsMobile(): boolean {
  return useDevice().cls === "phone";
}
