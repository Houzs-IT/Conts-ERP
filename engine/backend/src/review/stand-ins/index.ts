// Conts only: the store review copy calls no outside service. The calls the engine would make are answered here, inside
// the Worker, and nothing is sent. Only src/review/ imports this.
import type { Env } from "../../types";
import { aiAnswer } from "./ai";
import { appAnswer, hinlimAnswer, mailAnswer, mapsAnswer } from "./services";

/** Not a key to anything. */
export const STAND_IN_KEY = "review-stand-in";

/** The engine's settings with a placeholder where it looks for a key before calling a service. */
export function standInEnv(env: Env): Env {
  return {
    ...env,
    RESEND_API_KEY: STAND_IN_KEY,
    ANTHROPIC_API_KEY: STAND_IN_KEY,
    GOOGLE_MAPS_API_KEY: STAND_IN_KEY,
    HINLIM_API_USER: STAND_IN_KEY,
    HINLIM_API_PASSWORD: STAND_IN_KEY,
  };
}

type Answer = (request: Request, url: URL) => Promise<Response>;

const ANSWERS: ReadonlyMap<string, Answer> = new Map<string, Answer>([
  ["https://api.resend.com", mailAnswer],
  ["https://api.anthropic.com", aiAnswer],
  ["https://maps.googleapis.com", mapsAnswer],
  ["https://pim.hinlim.com:11115", hinlimAnswer],
]);

/** `fetch` that answers a stood-in service itself and hands every other call to `send`. `appOrigin` is the copy's own
 *  screens address, where the engine's calls back to the app are made. */
export function standingIn(send: typeof fetch, appOrigin: () => string | null): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const answer = ANSWERS.get(url.origin) ?? (url.origin === appOrigin() && url.pathname.startsWith("/api/supply-chain/") ? appAnswer : null);
    if (!answer) return send(input, init);
    return answer(new Request(input, init), url);
  }) as typeof fetch;
}
