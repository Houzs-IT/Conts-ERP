// node --test src/lib/layers.test.mjs. Walk W7-1 (26 Dec 2026): Create reservation's unit list opened on layer 75,
// behind its dialog on 80, so no unit could be clicked. The list layer and the dialog layers now come from one file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ABOVE_DIALOGS_LAYER, DIALOG_LAYER, DIALOG_OVER_LAYER } from './layers.ts';

const source = (path) => readFileSync(new URL(`../components/${path}`, import.meta.url), 'utf8');

test('a dropped-down list sits above every dialog, the "over" layer included', () => {
  assert.ok(DIALOG_OVER_LAYER > DIALOG_LAYER);
  assert.ok(ABOVE_DIALOGS_LAYER > DIALOG_OVER_LAYER);
});

test('Floating, Modal and ConfirmDialog read their layer from layers.ts, not a number of their own', () => {
  const floating = source('DataTableParts.tsx');
  assert.match(floating, /zIndex: ABOVE_DIALOGS_LAYER/);
  assert.doesNotMatch(floating, /zIndex:\s*\d/);

  const modal = source('Modal.tsx');
  assert.match(modal, /layer === 'over' \? DIALOG_OVER_LAYER : DIALOG_LAYER/);
  assert.doesNotMatch(modal, /layer === 'over' \? 'z-\[/);

  const confirm = source('ConfirmDialog.tsx');
  assert.match(confirm, /zIndex: DIALOG_OVER_LAYER/);
  assert.doesNotMatch(confirm, /\bz-\[\d+\]/);
});

test('the reservation dialog is on the "over" layer, and its unit list is a Floating panel', () => {
  assert.match(source('booking/BookingDrawer.tsx'), /export function CentreModal[\s\S]*?layer="over"/);
  assert.match(source('booking/UnitPicker.tsx'), /<Floating anchor=\{box\}/);
});
