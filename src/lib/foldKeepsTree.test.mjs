// A fold, unfold or rotate on a touch device must not change which component tree a screen shows (lib/treeDevice.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// The hook itself, run against a stand-in for React: state is kept by call order from one render to the next, which is
// all useTreeDevice relies on.
const fakeReact = `
  export const slots = []; let next = 0;
  export const render = (hook) => { next = 0; return hook(); };
  export const reset = () => { slots.length = 0; };
  export function useState(initial) {
    const i = next++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], (v) => { slots[i] = v; }];
  }
  export function useEffect() {}
`;
const fakeReactUrl = `data:text/javascript,${encodeURIComponent(fakeReact)}`;
registerHooks({
  // The app's own imports carry no extension, which node needs.
  resolve: (specifier, context, next) => (specifier === 'react' ? { url: fakeReactUrl, shortCircuit: true }
    : next(specifier === './deviceClass' ? './deviceClass.ts' : specifier, context)),
});
const react = await import(fakeReactUrl);
const { readDevice } = await import('./deviceClass.ts');
const { treeClass, useTreeDevice } = await import('./treeDevice.ts');

test('a touch device keeps the tree it opened with', () => {
  assert.equal(treeClass('phone', 'tablet', true), 'phone');
  assert.equal(treeClass('tablet', 'phone', true), 'tablet');
  assert.equal(treeClass('desktop', 'tablet', true), 'desktop');
});

test('a mouse follows the window as before', () => {
  assert.equal(treeClass('phone', 'desktop', false), 'desktop');
  assert.equal(treeClass('desktop', 'phone', false), 'phone');
});

test('the calendar chooses between its two trees by that rule', () => {
  const page = readFileSync(new URL('../pages/CalendarPage.tsx', import.meta.url), 'utf8');
  const chooser = page.slice(page.indexOf('export default function CalendarPage'), page.indexOf('function CalendarBoard'));
  assert.match(chooser, /useTreeDevice\(\) === 'phone'/);
});

function screenOn({ touch }) {
  const store = new Map();
  globalThis.window = { innerWidth: 390, innerHeight: 844, location: { search: '' } };
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  globalThis.matchMedia = () => ({ matches: touch });
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: '' }, configurable: true });
  react.reset();
  // useDevice reads the window into state on a resize; write the same thing into its slot.
  return (width) => {
    if (width) {
      window.innerWidth = width;
      react.slots[0] = readDevice();
    }
    return react.render(useTreeDevice);
  };
}

test('useTreeDevice holds the class a touch screen opened with', () => {
  const show = screenOn({ touch: true });
  assert.equal(show(), 'phone');
  assert.equal(show(884), 'phone');
  assert.equal(show(1280), 'phone');
});

test('useTreeDevice follows a mouse window', () => {
  const show = screenOn({ touch: false });
  assert.equal(show(), 'phone');
  assert.equal(show(1280), 'desktop');
});
