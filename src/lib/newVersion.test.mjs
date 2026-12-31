// node --test src/lib/newVersion.test.mjs. A new version loads by itself only when nothing would be lost.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { watchNewVersion, isBusyHere, couldLose, claimVersion, BACK_AFTER_MS, IDLE_AFTER_MS, CHECK_EVERY_MS } = await import('./newVersion.ts');
const { watchFields, hasFilledBox, forgetScreen, hasActed, beforeQuestion } = await import('./inUse.ts');
const { sentOff, sinceSave, savingNow, savedSince, TAB_OLD_AFTER_MS } = await import('./onTheWay.ts');
const { holdUnsavedWork } = await import('./unsavedWork.ts');
const { keepForNewVersion, readKept, dropKept, dropAllKept } = await import('./keptScreen.ts');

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
  const stopFields = watchFields(doc);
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

test('typed text survives both; on another screen the empty box holds nothing', async t => {
  const tab = await openTab(t);
  const typed = box('text', 'half a reply');
  tab.doc.send('input', typed);
  await tab.pass(IDLE_AFTER_MS + 60_000);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
  typed.value = '';
  forgetScreen();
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

/** A button of the app's own (Select, Switch, a plain toggle): no field, no link. */
const button = () => ({ isConnected: true, matches: () => false, closest: () => null, getClientRects: () => [1] });

test('a pick in the shared drop-down or a flipped switch holds both moments', async t => {
  const tab = await openTab(t);
  const own = button();
  tab.doc.send('click', own);
  tab.doc.send('change', own);
  await tab.pass(IDLE_AFTER_MS + 60_000);
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
  // Refresh now does not ask just because something was pressed.
  assert.equal(couldLose(tab.doc, '/inbox'), false);
  forgetScreen();
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, ['v2']);
});

test('scrolling and following a link hold nothing', async t => {
  const tab = await openTab(t);
  tab.doc.send('scroll');
  tab.doc.send('click', { closest: () => ({}), matches: () => false });
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, ['v2']);
});

test('the picked-file mark goes when a save started after the pick succeeds, or on another screen', async t => {
  let clock = 1_000;
  t.mock.method(performance, 'now', () => clock);
  const tab = await openTab(t);
  const early = sentOff(true, () => clock);
  clock = 2_000;
  tab.doc.send('change', { ...box('file'), isConnected: true });
  const pickedAt = clock;
  early(true);
  clock = 3_000;
  sentOff(true, () => clock)(false);
  assert.equal(savedSince(pickedAt), false);
  clock = 30_000;
  assert.equal(couldLose(tab.doc, '/inbox'), true);
  sentOff(true, () => clock)(true);
  clock = 60_000;
  assert.equal(couldLose(tab.doc, '/inbox'), false);
  tab.doc.send('change', { ...box('file') });
  assert.equal(couldLose(tab.doc, '/inbox'), true);
  forgetScreen();
  assert.equal(couldLose(tab.doc, '/inbox'), false);
});

test('back from the camera, before the photo has arrived, nothing reloads', async t => {
  const tab = await openTab(t);
  tab.doc.send('click', button());
  await tab.away(BACK_AFTER_MS);
  assert.deepEqual(tab.reloads, []);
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
  answered(true);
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

test('signing out drops what was kept', () => {
  const m = new Map([['conts-kept-field-home', 'repairs'], ['other', 'x']]);
  globalThis.sessionStorage = { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.get(k) ?? null, removeItem: k => m.delete(k) };
  dropAllKept();
  assert.deepEqual([...m.keys()], ['other']);
});

test('a missing file fetched by a menu hover leaves the page alone, until another screen is opened', async () => {
  const { quietly, fetchingQuietly } = await import('./quietImport.ts');
  let fail;
  const load = quietly(() => new Promise((_, no) => { fail = no; }), '/owners', '/inbox').catch(() => {});
  assert.equal(fetchingQuietly('/inbox'), true);
  assert.equal(fetchingQuietly('/owners'), false);
  // A screen that was not hovered has been asked for too.
  assert.equal(fetchingQuietly('/units'), false);
  fail(new Error('gone'));
  await load;
  assert.equal(fetchingQuietly('/inbox'), false);
});

test('a press on the update bar, or on its question, is not doing something on the screen', () => {
  const doc = fakeDoc();
  const stop = watchFields(doc);
  const inBar = { closest: sel => (sel.includes('[data-new-version]') ? {} : null), matches: () => false };
  doc.send('click', inBar);
  assert.equal(hasActed(), false);
  const answered = beforeQuestion();
  doc.send('click', { closest: () => null, matches: () => false });
  answered();
  assert.equal(hasActed(), false);
  stop();
});
