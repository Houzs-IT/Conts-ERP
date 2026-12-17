import type { Env } from '../_lib/db';

const SCAN_TOKEN = /^[A-Za-z0-9_-]{1,128}$/;

export function engineScanAddress(engineSite: string | undefined, token: string): string | null {
  if (!engineSite || !SCAN_TOKEN.test(token)) return null;
  return `${engineSite.replace(/\/+$/, '')}/d/${token}`;
}

export const onRequest: PagesFunction<Env> = ({ params, env }) => {
  const engineAddress = engineScanAddress(env.SCM_ENGINE_SITE, String(params.token));
  return engineAddress ? Response.redirect(engineAddress, 302) : new Response('Not found', { status: 404 });
};
