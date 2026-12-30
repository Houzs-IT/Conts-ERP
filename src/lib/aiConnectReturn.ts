/** An AI Connector's "Allow?" screen (/ai-connect?request=..., or Dream Crafter's /dream-crafter-ai-connect) opened by someone who is not signed in yet: sign-in
 *  sends everyone to their home screen (session.tsx), so the address is kept here for the tab and taken back once. */
const KEY = 'conts.aiConnectReturn';

/** A quotation the IR CRM sent over to become a sales order (engine conts/ir-crm orderAddress): the salesperson often
 *  arrives signed out, and must come back to the filled New Sales Order. Only this exact address is ever returned to. */
export function isQuoteAddress(pathWithQuery: string): boolean {
  const [path, query = ''] = pathWithQuery.split('?');
  return path === '/engine' && /^\/scm\/sales-orders\/new\?irQuote=[0-9a-f-]{36}$/i.test(new URLSearchParams(query).get('path') ?? '');
}

export function rememberAiConnect(pathWithQuery: string) {
  try { sessionStorage.setItem(KEY, pathWithQuery); } catch { /* storage refused: they start again from the AI app */ }
}

/** The kept /ai-connect address, once (it is removed as it is read), or null. */
export function takeAiConnect(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return v && (/^\/(dream-crafter-)?ai-connect\?request=[A-Za-z0-9_%-]+$/.test(v) || isQuoteAddress(v)) ? v : null;
  } catch {
    return null;
  }
}
