export type NativeFix = {
  latitude: number;
  longitude: number;
  accuracy: number;
  simulated: boolean;
  bearing: number | null;
  speed: number | null;
  time: number | null;
};

type WatcherOptions = {
  backgroundMessage?: string;
  backgroundTitle?: string;
  requestPermissions?: boolean;
  stale?: boolean;
  distanceFilter?: number;
};

type BackgroundGeolocationPlugin = {
  addWatcher(
    options: WatcherOptions,
    callback: (position?: NativeFix, error?: { code?: string; message?: string }) => void,
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
};

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  Plugins?: { BackgroundGeolocation?: BackgroundGeolocationPlugin };
};

const cap = (): CapacitorGlobal | undefined =>
  (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;

export function isNativeApp(): boolean {
  try {
    return cap()?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

export function hasBackgroundLocation(): boolean {
  return isNativeApp() && !!cap()?.Plugins?.BackgroundGeolocation;
}

export type NativeWatchHandle = { stop: () => void };

export function startBackgroundWatch(opts: {
  onFix: (fix: NativeFix) => void;
  onError?: (message: string) => void;
  distanceFilterM?: number;
}): NativeWatchHandle {
  const plugin = cap()?.Plugins?.BackgroundGeolocation;
  if (!plugin) return { stop: () => {} };

  let watcherId: string | null = null;
  let stopped = false;

  plugin
    .addWatcher(
      {
        backgroundMessage: 'Sharing your location with dispatch for this delivery run.',
        backgroundTitle: 'Delivery in progress',
        requestPermissions: true,
        stale: false,
        distanceFilter: opts.distanceFilterM ?? 30,
      },
      (position, error) => {
        if (stopped) return;
        if (error) {
          opts.onError?.(error.message || error.code || 'location error');
          return;
        }
        if (position) opts.onFix(position);
      },
    )
    .then((id) => {
      watcherId = id;
      if (stopped) void plugin.removeWatcher({ id }).catch(() => {});
    })
    .catch((e: unknown) => opts.onError?.(e instanceof Error ? e.message : 'could not start location'));

  return {
    stop: () => {
      stopped = true;
      if (watcherId) {
        const id = watcherId;
        watcherId = null;
        void plugin.removeWatcher({ id }).catch(() => {});
      }
    },
  };
}
