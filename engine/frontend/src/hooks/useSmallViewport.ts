import { useEffect, useState } from "react";

export const SMALL_VIEWPORT_QUERY = "(max-width: 639px)";

export function readSmallViewport(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.(SMALL_VIEWPORT_QUERY).matches ?? window.innerWidth < 640;
}

export function useSmallViewport(): boolean {
  const [small, setSmall] = useState(readSmallViewport);

  useEffect(() => {
    const media = window.matchMedia?.(SMALL_VIEWPORT_QUERY);
    const update = () => setSmall(media?.matches ?? window.innerWidth < 640);
    update();

    if (media?.addEventListener) {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }

    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return small;
}
