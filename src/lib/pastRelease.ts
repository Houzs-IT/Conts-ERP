const RELEASE_WAITS_MS = [400, 1500];

async function neverReachedOurServer(response: Response): Promise<boolean> {
  if (response.status !== 404 || !/text\/html/i.test(response.headers.get('content-type') ?? '')) return false;
  return /Deployment Not Found/i.test(await response.clone().text().catch(() => ''));
}

/** For about a minute after a release Cloudflare answers some requests "Deployment Not Found" (Hookka 292aa8cd4). No program saw them, so a save is safe to send again too. */
export async function fetchPastRelease(ask: () => Promise<Response>): Promise<Response> {
  for (const wait of RELEASE_WAITS_MS) {
    const response = await ask();
    if (!(await neverReachedOurServer(response))) return response;
    await new Promise((go) => setTimeout(go, wait));
  }
  return ask();
}
