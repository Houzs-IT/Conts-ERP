// node --test src/lib/aiBriefHooks.test.mjs. React throws when a screen runs fewer hooks than on its last draw.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);

test('the morning brief settings run the same hooks whether or not they could load', async () => {
  const { build } = await import('esbuild');
  const stubs = {
    react: `export const useState = start => [globalThis.zzState(start), () => {}];
      export const useEffect = () => { globalThis.zzHooks++; };
      export const useCallback = fn => { globalThis.zzHooks++; return fn; };`,
    'react-router-dom': 'export const Link = () => null; export const useSearchParams = () => [new URLSearchParams()];',
    '../components/Button': 'export const Button = () => null;',
    '../components/Select': 'export const Select = () => null;',
    '../components/Switch': 'export const Switch = () => null;',
    '../components/Toast': 'export const useToast = () => () => {};',
    '../lib/api': 'export const api = {}; export const errorMessage = () => "";',
    '../lib/format': 'export const dateTimeShort = () => ""; export const plural = () => "";',
  };
  const { outputFiles: [bundle] } = await build({
    entryPoints: [fileURLToPath(new URL('../pages/AiBriefSettings.tsx', import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', external: ['react/jsx-runtime'], logLevel: 'silent',
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /.*/ }, a => (a.path in stubs ? { path: a.path, namespace: 'stub' } : undefined));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ loader: 'js', contents: stubs[a.path] }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.text)(require, module, module.exports);

  /** How many hooks one draw runs; the second state is the load error. */
  const hooks = error => {
    let state = 0;
    globalThis.zzHooks = 0;
    globalThis.zzState = start => { globalThis.zzHooks++; return state++ === 1 ? error : start; };
    module.exports.AiBriefSettings();
    return globalThis.zzHooks;
  };
  assert.equal(hooks('No access.'), hooks(null));
});
