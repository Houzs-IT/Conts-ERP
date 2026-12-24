import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { hasSofaMixConflict, sofaMixIntroduced } from '../vendor/shared/so-variant-rule';
vi.mock('../conts/flowFlags', () => ({ CONTS_SOFA_MIX_RULE_ON: true, CONTS_ADDRESS_LINE_CAP: true }));


const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

const mobileSource = read('src/mobile/MobileNewSO.tsx');
const desktopDetailSource = read('src/pages/scm-v2/SalesOrderDetail.tsx');

const saveBody = (): string => {
  const start = mobileSource.indexOf('async function save(asDraft = false) {');
  expect(start, 'MobileNewSO save() anchor not found').toBeGreaterThan(-1);
  const end = mobileSource.indexOf('const patchLine = (key: string', start);
  expect(end, 'MobileNewSO save() end anchor not found').toBeGreaterThan(start);
  return mobileSource.slice(start, end);
};

describe('the rule the guard has to match', () => {
  test('a pre-rule mixed order is grandfathered — re-saving it introduces nothing', () => {
    expect(hasSofaMixConflict(['sofa', 'bedframe'])).toBe(true);
    expect(sofaMixIntroduced(['sofa', 'bedframe'], ['sofa', 'bedframe'])).toBe(false);
  });

  test('adding a sofa to a bedframe order still IS introducing the mix', () => {
    expect(sofaMixIntroduced(['bedframe'], ['bedframe', 'sofa'])).toBe(true);
  });
});

describe('mobile hands the differential question to the backend, like the server', () => {
  const draftBody = (): string => {
    const start = mobileSource.indexOf('const buildSoValidateDraft = useCallback((asDraftFlag: boolean) => ({');
    expect(start, 'buildSoValidateDraft anchor not found').toBeGreaterThan(-1);
    const end = mobileSource.indexOf('}), [', start);
    expect(end, 'buildSoValidateDraft end anchor not found').toBeGreaterThan(start);
    return mobileSource.slice(start, end);
  };

  test('save() posts to the backend validate and keeps NO client mix rule', () => {
    const body = saveBody();
    expect(body, 'mobile save() must reach the backend authority').toContain('/mfg-sales-orders/validate');
    expect(body, 'the phone must not keep the flat create-path rule').not.toContain('hasSofaMixConflict(');
    expect(body, 'the phone must not keep a client differential rule either').not.toContain('sofaMixIntroduced(');
  });

  test('the draft carries the STORED line groups as origItemGroups (the "before" set)', () => {
    expect(draftBody()).toContain('origItemGroups: origItems.map((it) => it.item_group)');
  });

  test('desktop moves together — it also hands the differential to the backend', () => {
    expect(desktopDetailSource).toContain('/mfg-sales-orders/validate');
    expect(desktopDetailSource).toContain('origItemGroups: items.map((it) => it.item_group)');
    expect(desktopDetailSource, 'desktop must not keep the flat create-path rule')
      .not.toContain('hasSofaMixConflict(');
    expect(desktopDetailSource, 'desktop must not keep a client differential rule either')
      .not.toContain('sofaMixIntroduced(');
  });
});
