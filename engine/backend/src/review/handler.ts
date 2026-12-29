// Conts only: every request to the store review copy passes here before the engine sees it.
import { getPath } from "hono/utils/url";
import type { Env } from "../types";
import { egressPolicy, reviewEnv, settingsProblems, type ReviewBindings } from "./env";
import { setEgressPolicy } from "./install-guard";
import { readProof } from "./proof";
import { changesAccounts, isClosed } from "./refusals";
import { ROWS_PATH, takeRows } from "./rows";
import { standInEnv } from "./stand-ins";

type App = { fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> };

const RECHECK_MS = 60_000;

const refuse = (status: number, error: string) => Response.json({ error, message: error }, { status });
const UNAVAILABLE = "The demo copy is not available right now.";

/** The engine as the store review copy serves it. Anything that cannot be proved is answered 503. */
export function reviewHandler(app: App, prove: (env: ReviewBindings) => Promise<string[]> = readProof) {
  let provedAt: number | null = null;
  return async (request: Request, env: ReviewBindings, ctx: ExecutionContext): Promise<Response> => {
    try {
      const path = getPath(request);
      if (isClosed(path)) return refuse(404, "This is not available in the demo copy.");
      const settings = settingsProblems(env);
      if (settings.length) {
        setEgressPolicy(null);
        console.error("[review] refusing to serve:", settings.join("; "));
        return refuse(503, UNAVAILABLE);
      }
      setEgressPolicy(egressPolicy(env));
      if (provedAt === null || Date.now() - provedAt > RECHECK_MS) {
        provedAt = null;
        const problems = await prove(env);
        if (problems.length) {
          console.error("[review] refusing to serve:", problems.join("; "));
          return refuse(503, UNAVAILABLE);
        }
        provedAt = Date.now();
      }
      if (changesAccounts(request.method, path)) {
        return refuse(403, "Accounts and mailboxes are kept as they are in the demo copy. Nothing was changed.");
      }
      if (path === ROWS_PATH) return await takeRows(request, env, env.REVIEW_SSO_SECRET ?? "");
      return await app.fetch(request, standInEnv(reviewEnv(env)), ctx);
    } catch (err) {
      console.error("[review] request failed:", err instanceof Error ? err.message : String(err));
      return refuse(503, UNAVAILABLE);
    }
  };
}
