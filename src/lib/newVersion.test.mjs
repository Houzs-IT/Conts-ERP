// node --test src/lib/newVersion.test.mjs. A new version loads by itself only when nothing would be lost.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { watchNewVersion, isBusyHere, claimVersion, BACK_AFTER_MS, IDLE_AFTER_MS, CHECK_EVERY_MS } = await import('./newVersion.ts');
const { watchFields, hasFilledBox } = await import('./inUse.ts');
const { sentOff, sinceSave, savingNow, TAB_OLD_AFTER_MS } = await import('./onTheWay.ts');
const { holdUnsavedWork } = await import('./unsavedWork.ts');
const { keepForNewVersion, readKept, dropKept } = await import('./keptScreen.ts');

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };

/** A box on the page: enough of an element for the field watcher. */
const box = (type = 'text', value = '') => ({ type, value, isConnected: true, matches: () => true, getClientRects: () => [1] });

function fakeDoc() {
  const doc = new EventTarget();
  Object.assign(doc, { visibilityState: 'visible', activeElement: null, boxes: [], dialogs: [], frame: null });
  doc.querySelectorAll = sel => (sel.includes('dialog') ? doc.dialogs : doc.boxes);
  doc.querySelector = () => doc.frame;
  /** An event whose target is `el`, as a capture listener on the page sees it. */
  doc.send = (type, el, extra = {}) => {
    const e = new Event(type);
    if (el) Object.defineProperty(e, 'target', { value: el });
    Object.assign(e, extra);
    doc.dispatchEvent(e);
  };
  return doc;
}

const settle = () => new Promise(done => setImmediate(done));

/** A tab loaded two hours ago with a newer version out, on a clock the test turns. */
async function openTab(t, { age = TAB_OLD_AFTER_MS, version = 'v2', storage = memory() } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  globalThis.sessionStorage = storage;
  const doc = fakeDoc();
  const reloads = [];
  let asked = 0;
  const stopFields = watchFields(doc, () => '/inbox');
  const watch = watchNewVersion({
    doc, win: new EventTarget(),
    latest: async () => { asked++; return version; },
    found: () => {},
    busy: () => isBusyHere(doc, '/inbox'),
    sinceSave: () => sinceSave(performance.now()),
    ageMs: () => age,
    reload: v => reloads.push(v),
  });
  t.after(() => { watch.stop(); stopFields(); });
  await settle();
  const pass = async ms => { for (let left = ms; left > 0; left -= 1_000) { t.mock.timers.tick(Math.min(left, 1_000)); await settle(); } };
  const show = async state => { doc.visibilityState = state; doc.send('visibilitychange'); await settle(); };
  const away = async ms => { await show('hidden'); await pass(ms); await show('visible'); };
  return { doc, reloads, pass, show, away, asked: () => asked };
}

test('checks on opening, then every two minutes, and never while hidden', async t => {
  const tab = await openTab(t, { version: null });
  assert.equal(tab.asked(), 1);
  await tab.pass(CHECK_EVERY_MS);
  assert.equal(tab.asked(), 2);
  await tab.show('hidden');
  await tab.pass(3 * CHECK_EVERY_MS);
  assert.equal(tab.asked(), 2);
});

test('coming back after two minutes away takes the new version, a shorter absence does not', async t => {
  const tab = await openTab(t);
  await tab.away(BACK_AFTER_MS - 1_000);
  assert.deepEqual(tab.reloads, []);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, ['v2']);
});

test('ten minutes without a touch takes it; a touch starts the ten minutes again', async t => {
  const tab = await openTab(t);
  await tab.pass(IDLE_AFTER_MS - 60_000);
  tab.doc.send('pointerdown');
  await tab.pass(IDLE_AFTER_MS - 30_000);
  assert.deepEqual(tab.reloads, []);
  await tab.pass(60_000);
  assert.deepEqual(tab.reloads, ['v2']);
});

test('typed text survives both, until the box is gone or empty', async t => {
  const tab = await openTab(t);
  const typed = box('text', 'half a reply');
  tab.doc.send('input', typed);
  await tab.pass(IDLE_AFTER_MS + 60_000);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
  typed.value = '';
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, ['v2']);
});

test('a picked file survives, even when the input leaves the page', async t => {
  const tab = await openTab(t);
  const input = box('file');
  tab.doc.send('change', input);
  input.isConnected = false;
  await tab.pass(IDLE_AFTER_MS + 60_000);
  assert.deepEqual(tab.reloads, []);
});

test('a dropped file survives', async t => {
  const tab = await openTab(t);
  tab.doc.send('drop', null, { dataTransfer: { files: [{}] } });
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
});

test('a declared unsaved form, an open dialog, the cursor in a box and the supply chain frame all hold it', async t => {
  const tab = await openTab(t);
  const held = [];
  const release = holdUnsavedWork();
  held.push(isBusyHere(tab.doc, '/inbox'));
  release();
  tab.doc.dialogs = [box()];
  held.push(isBusyHere(tab.doc, '/inbox'));
  tab.doc.dialogs = [];
  tab.doc.activeElement = box();
  held.push(isBusyHere(tab.doc, '/inbox'));
  tab.doc.activeElement = null;
  tab.doc.frame = {};
  held.push(isBusyHere(tab.doc, '/inbox'));
  tab.doc.frame = null;
  held.push(isBusyHere(tab.doc, '/properties/units/new'), isBusyHere(tab.doc, '/inbox'));
  assert.deepEqual(held, [true, true, true, true, true, false]);
});

test('a save on its way is not cut, nor in the ten seconds after', async t => {
  let clock = 50_000;
  t.mock.method(performance, 'now', () => clock);
  const tab = await openTab(t);
  const answered = sentOff(true);
  assert.equal(savingNow(clock), true);
  await tab.pass(IDLE_AFTER_MS + 60_000);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
  answered();
  clock += 9_000;
  assert.equal(savingNow(clock), true);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
  clock += 2_000;
  assert.equal(savingNow(clock), false);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, ['v2']);
});

test('no second reload within two hours of the last: a page just loaded stays', async t => {
  const tab = await openTab(t, { age: TAB_OLD_AFTER_MS - 1 });
  await tab.pass(IDLE_AFTER_MS + 60_000);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
});

test('a page still old after loading a version does not load it again', async t => {
  const storage = memory();
  claimVersion('v2', () => storage);
  const tab = await openTab(t, { storage });
  await tab.pass(IDLE_AFTER_MS + 60_000);
  assert.deepEqual(tab.reloads, []);
});

test('never by itself when storage is refused', () => {
  assert.equal(claimVersion('v2', () => { throw new Error('refused'); }), false);
});

test('the sign-in screen waits while a box is filled', () => {
  const doc = fakeDoc();
  doc.boxes = [box('text', ''), box('checkbox', 'on')];
  assert.equal(hasFilledBox(doc), false);
  doc.boxes.push(box('password', 'x'));
  assert.equal(hasFilledBox(doc), true);
});

test('a screen chosen in memory comes back once, so the person is where they were', () => {
  globalThis.sessionStorage = memory();
  keepForNewVersion('field-home', 'repairs');
  assert.equal(readKept('field-home'), 'repairs');
  dropKept('field-home');
  assert.equal(readKept('field-home'), null);
});
