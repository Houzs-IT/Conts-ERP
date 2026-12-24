import { useEffect, useRef, useState } from "react";
import { BUILD_ID_META, readBuildId } from "../lib/buildId";

export function latestBuildIdFrom(html: string): string | null {
  const tag = html.match(new RegExp(`<meta[^>]*\\bname=["']${BUILD_ID_META}["'][^>]*>`, "i"))?.[0];
  const content = tag?.match(/\bcontent=["']([^"']*)["']/i)?.[1]?.trim();
  return content ? content : null;
}

function bootBuildId(): string | null {
  if (typeof document === "undefined") return null;
  const id = readBuildId(document);
  return id !== "dev" ? id : null;
}

export interface VersionCheckOptions {
  routeKey: string | null;
  intervalMs?: number;
}

export function useVersionCheck(
  { routeKey, intervalMs = 60_000 }: VersionCheckOptions,
): { updateReady: boolean } {
  const [updateReady, setUpdateReady] = useState(false);
  const checkNow = useRef<() => void>(() => {});

  useEffect(() => {
    const boot = bootBuildId();
    if (!boot) return;
    let stopped = false;

    const check = async () => {
      if (stopped || document.hidden || updateReady) return;
      try {
        const res = await fetch(`/index.html?_=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const latest = latestBuildIdFrom(await res.text());
        if (latest && latest !== boot) {
          setUpdateReady(true);
          stopped = true;
        }
      } catch {
        /* network blip — ignore */
      }
    };

    const id = window.setInterval(() => {
      void check();
    }, intervalMs);
    const onVis = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", onVis);
    checkNow.current = () => { void check(); };
    void check();

    return () => {
      stopped = true;
      checkNow.current = () => {};
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [intervalMs, updateReady]);

  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    checkNow.current();
  }, [routeKey]);

  return { updateReady };
}
