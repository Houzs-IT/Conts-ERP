export type RouteHandler = (ctx: never) => Response | Promise<Response>;
export interface ApiRoute { path: string; method: '' | 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; handler: RouteHandler }

const compiled = new WeakMap<ApiRoute, { re: RegExp; keys: { name: string; many: boolean }[] }>();

const escape = (s: string) => s.replace(/[.+?^${}()|[\]\\*]/g, '\\$&');

export function compileRoute(path: string): { re: RegExp; keys: { name: string; many: boolean }[] } {
  const keys: { name: string; many: boolean }[] = [];
  let src = '';
  for (const seg of path.split('/').filter(Boolean)) {
    const many = /^:(\w+)\*$/.exec(seg);
    const one = /^:(\w+)$/.exec(seg);
    if (many) { keys.push({ name: many[1], many: true }); src += '(?:/([^/]+(?:/[^/]+)*))?'; }
    else if (one) { keys.push({ name: one[1], many: false }); src += '/([^/]+?)'; }
    else src += `/${escape(seg)}`;
  }
  return { re: new RegExp(`^${src || ''}/?$`, 'i'), keys };
}

export function matchRoute(routes: ApiRoute[], path: string, method?: string): { route: ApiRoute; params: Record<string, string | string[]> } | null {
  for (const route of routes) {
    if (method && route.method && route.method !== method) continue;
    let c = compiled.get(route);
    if (!c) { c = compileRoute(route.path); compiled.set(route, c); }
    const m = c.re.exec(path);
    if (!m) continue;
    const params: Record<string, string | string[]> = {};
    c.keys.forEach((k, i) => {
      const v = m[i + 1];
      if (v === undefined) return;
      params[k.name] = k.many ? v.split('/') : v;
    });
    return { route, params };
  }
  return null;
}
