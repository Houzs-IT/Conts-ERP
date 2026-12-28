/** Whether this page runs inside the phone app (the Capacitor shell). A browser build of Capacitor says it is not native. */
export function inPhoneApp(w: unknown): boolean {
  const cap = (w as { Capacitor?: { isNativePlatform?: () => boolean } } | undefined)?.Capacitor;
  return !!cap && (cap.isNativePlatform?.() ?? true);
}

/** The "Keep me signed in" choice that goes on to the code step: the tick of the form that was used. A reset link has
 *  no tick, so it never lasts. */
export function codeStepRemember(from: 'signin' | 'pin' | 'reset', office: boolean, worker: boolean): boolean {
  return from === 'signin' ? office : from === 'pin' ? worker : false;
}
