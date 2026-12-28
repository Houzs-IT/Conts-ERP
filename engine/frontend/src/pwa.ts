let deferredPrompt: any = null;
const installListeners = new Set<(canInstall: boolean) => void>();
const onlineListeners = new Set<(online: boolean) => void>();

let updateAvailable = false;
const updateListeners = new Set<(available: boolean) => void>();
function notifyUpdate() {
  if (updateAvailable) return;
  updateAvailable = true;
  for (const fn of updateListeners) fn(true);
}

export function registerPwa() {
  if (import.meta.env.DEV) {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => regs.forEach((r) => r.unregister()))
        .catch(() => {});
    }
    if (typeof caches !== "undefined") {
      caches
        .keys()
        .then((keys) => keys.forEach((k) => caches.delete(k)))
        .catch(() => {});
    }
  } else if ("serviceWorker" in navigator) {
    const hadControllerAtLoad = !!navigator.serviceWorker.controller;

    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => {
          reg.update().catch(() => {});

          const recheck = () => reg.update().catch(() => {});
          document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") recheck();
          });
          setInterval(recheck, 60_000);

          reg.addEventListener("updatefound", () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (installing.state === "installed" && navigator.serviceWorker.controller) {
                notifyUpdate();
              }
            });
          });
        })
        .catch((e) => {
          console.warn("[pwa] SW registration failed:", e);
        });
    });

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadControllerAtLoad) notifyUpdate();
    });
  }

  window.addEventListener("beforeinstallprompt", (e: any) => {
    e.preventDefault();
    deferredPrompt = e;
    notifyInstall(true);
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notifyInstall(false);
  });

  window.addEventListener("online", () => notifyOnline(true));
  window.addEventListener("offline", () => notifyOnline(false));
}

function notifyInstall(canInstall: boolean) {
  for (const fn of installListeners) fn(canInstall);
}
function notifyOnline(online: boolean) {
  for (const fn of onlineListeners) fn(online);
}

export function onInstallAvailability(fn: (canInstall: boolean) => void): () => void {
  installListeners.add(fn);
  fn(deferredPrompt != null);
  return () => installListeners.delete(fn);
}

export function onOnline(fn: (online: boolean) => void): () => void {
  onlineListeners.add(fn);
  fn(navigator.onLine);
  return () => onlineListeners.delete(fn);
}

export function onUpdateAvailable(fn: (available: boolean) => void): () => void {
  updateListeners.add(fn);
  fn(updateAvailable);
  return () => updateListeners.delete(fn);
}

export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferredPrompt) return "unavailable";
  try {
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    deferredPrompt = null;
    notifyInstall(false);
    return choice.outcome === "accepted" ? "accepted" : "dismissed";
  } catch {
    return "unavailable";
  }
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as any).standalone === true
  );
}

export function isIosInstallable(): boolean {
  const ua = window.navigator.userAgent;
  const isIos = /iphone|ipad|ipod/i.test(ua) ||
    (/macintosh/i.test(ua) && "ontouchend" in document);
  const isSafari = /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
  return isIos && isSafari && !isStandalone();
}

export function isAndroidInstallable(): boolean {
  return /android/i.test(window.navigator.userAgent) && !isStandalone();
}
