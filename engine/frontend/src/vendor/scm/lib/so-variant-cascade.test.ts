import { describe, expect, test } from 'vitest';
import {
  cascadeMasterVariants,
  followerVariants,
  masterVariantsByCategory,
  seedableMasterVariants,
  seedFollowerVariants,
  CASCADE_CATEGORIES,
  NEVER_INHERITED_KEYS,
  SPECIAL_ORDER_KEYS,
  type CascadeLine,
  type MasterVariantSnapshot,
} from './so-variant-cascade';

const sofa = (variants: Record<string, unknown> = {}): CascadeLine => ({ category: 'sofa', variants });

const run = (lines: CascadeLine[], prev: MasterVariantSnapshot, cats: ReadonlySet<string> | null = null) =>
  cascadeMasterVariants(lines, prev, cats);

describe('the owner report — two sofas added together, line 1 typed after', () => {
  test('line 2 follows the master typed AFTER both lines existed', () => {
    let lines = [sofa(), sofa()];
    let out = run(lines, {});
    expect(out.variants[1]).toEqual({});

    lines = [sofa({ fabricCode: 'AMOR-12', seatHeight: '21' }), sofa(out.variants[1]!)];
    out = run(lines, out.masters);
    expect(out.variants[1]).toEqual({ fabricCode: 'AMOR-12', seatHeight: '21' });
  });

  test('a line added AFTER the master was filled catches up too', () => {
    const master = sofa({ fabricCode: 'AMOR-12', seatHeight: '21' });
    const out = run([master, sofa()], { sofa: master.variants });
    expect(out.variants[1]).toEqual({ fabricCode: 'AMOR-12', seatHeight: '21' });
  });
});

describe("the owner's ruling — the master's LATEST change wins", () => {
  test('a follower changed BY HAND is overwritten when the master moves again', () => {
    const first = sofa({ seatHeight: '21' });
    let out = run([first, sofa()], {});
    expect(out.variants[1]).toEqual({ seatHeight: '21' });

    const handEdited = sofa({ seatHeight: '23' });
    out = run([first, handEdited], out.masters);
    expect(out.variants[1]).toBe(handEdited.variants);

    const moved = sofa({ seatHeight: '25' });
    out = run([moved, handEdited], out.masters);
    expect(out.variants[1]).toEqual({ seatHeight: '25' });
  });

  test('a follower edit made after the master last moved is NOT stomped on the next tick', () => {
    const master = sofa({ seatHeight: '21' });
    let out = run([master, sofa()], {});
    const handEdited = sofa({ seatHeight: '23' });
    out = run([master, handEdited], out.masters);
    out = run([master, handEdited], out.masters);
    out = run([master, handEdited], out.masters);
    expect(out.variants[1]).toEqual({ seatHeight: '23' });
  });

  test('the master is never itself a follower', () => {
    const master = sofa({ seatHeight: '21' });
    const out = run([master, sofa({ seatHeight: '23' })], {});
    expect(out.variants[0]).toBe(master.variants);
  });
});

describe('what never travels', () => {
  test('buildKey stays put — a follower must not be forged into the master sofa', () => {
    const out = run([sofa({ buildKey: 'B-1', seatHeight: '21' }), sofa()], {});
    expect(out.variants[1]).toEqual({ seatHeight: '21' });
    expect(out.variants[1]).not.toHaveProperty('buildKey');
  });

  test('remark stays per line', () => {
    const out = run([sofa({ remark: 'urgent', seatHeight: '21' }), sofa()], {});
    expect(out.variants[1]).toEqual({ seatHeight: '21' });
  });

  test('the FREE-TEXT special add-on note + its charge stay per line — HC-SO-007678 leak', () => {
    const out = run(
      [
        sofa({ extraAddonNote: 'add drawer left + right', extraAddonAmountRM: 150, seatHeight: '21' }),
        sofa(),
      ],
      {},
    );
    expect(out.variants[1]).toEqual({ seatHeight: '21' });
    expect(out.variants[1]).not.toHaveProperty('extraAddonNote');
    expect(out.variants[1]).not.toHaveProperty('extraAddonAmountRM');
  });

  test('the never-inherit list is exactly the per-line keys we know about', () => {
    expect([...NEVER_INHERITED_KEYS].sort()).toEqual([
      'buildKey',
      'extraAddonAmountRM',
      'extraAddonNote',
      'remark',
    ]);
    expect([...SPECIAL_ORDER_KEYS].sort()).toEqual([
      'specialChoices',
      'specialLabels',
      'specials',
    ]);
  });

  test('a blank master value does not blank a follower', () => {
    const follower = sofa({ seatHeight: '23' });
    const out = run([sofa({ seatHeight: '' }), follower], { sofa: { seatHeight: '21' } });
    expect(out.variants[1]).toBe(follower.variants);
  });

  test('fabric identity does not cross between two DIFFERENT split sofas', () => {
    const out = run(
      [sofa({ buildKey: 'B-1', fabricCode: 'AMOR-12', seatHeight: '21' }), sofa({ buildKey: 'B-2' })],
      {},
    );
    expect(out.variants[1]).toEqual({ buildKey: 'B-2', seatHeight: '21' });
  });

  test('fabric identity DOES cross between compartments of the same sofa', () => {
    const out = run(
      [sofa({ buildKey: 'B-1', fabricCode: 'AMOR-12' }), sofa({ buildKey: 'B-1' })],
      {},
    );
    expect(out.variants[1]).toEqual({ buildKey: 'B-1', fabricCode: 'AMOR-12' });
  });
});

describe('a sofa SET shares its special orders (owner 2026-09-22)', () => {
  test('picking specials on the first compartment propagates to the siblings', () => {
    const master = sofa({
      specials: ['Backcushion Firmer', 'Nylon Fabric', 'Seat Base Fully Cover with no Leg'],
      specialLabels: ['Backcushion Firmer', 'Nylon Fabric', 'Seat Base Fully Cover with no Leg'],
      specialChoices: { 'Backcushion Firmer': ['Firm'] },
      seatHeight: '35',
      legHeight: '1"',
    });
    const out = run([master, sofa(), sofa()], { sofa: {} });
    expect(out.variants[1]).toEqual(master.variants);
    expect(out.variants[2]).toEqual(master.variants);
  });

  test('specials do NOT cross between two DIFFERENT sofas on one order', () => {
    const out = run(
      [
        sofa({ buildKey: 'B-1', specials: ['Nylon Fabric'], seatHeight: '35' }),
        sofa({ buildKey: 'B-2' }),
      ],
      {},
    );
    expect(out.variants[1]).toEqual({ buildKey: 'B-2', seatHeight: '35' });
    expect(out.variants[1]).not.toHaveProperty('specials');
  });

  test('a sibling that hand-overrode its special is pulled back when line 1 moves again', () => {
    const first = sofa({ specials: ['Nylon Fabric'] });
    let out = run([first, sofa()], { sofa: {} });
    expect(out.variants[1]).toEqual({ specials: ['Nylon Fabric'] });

    const handEdited = sofa({ specials: ['Wooden Arm'] });
    out = run([first, handEdited], out.masters);
    expect(out.variants[1]).toBe(handEdited.variants);

    const moved = sofa({ specials: ['Nylon Fabric', 'Backcushion Firmer'] });
    out = run([moved, handEdited], out.masters);
    expect(out.variants[1]).toEqual({ specials: ['Nylon Fabric', 'Backcushion Firmer'] });
  });

  test('seedFollowerVariants leaves specials out — the live cascade fills them build-scoped', () => {
    expect(
      seedFollowerVariants({ specials: ['Nylon Fabric'], specialChoices: { x: ['y'] }, seatHeight: '35' }),
    ).toEqual({ seatHeight: '35' });
  });
});

describe('categories', () => {
  test('each category has its own master; a bedframe never drives a sofa', () => {
    const lines: CascadeLine[] = [
      { category: 'bedframe', variants: { gap: '2' } },
      sofa({ seatHeight: '21' }),
      { category: 'bedframe', variants: {} },
      sofa(),
    ];
    const out = run(lines, {});
    expect(out.variants[2]).toEqual({ gap: '2' });
    expect(out.variants[3]).toEqual({ seatHeight: '21' });
  });

  test('a line with no SKU picked neither masters nor follows', () => {
    const lines: CascadeLine[] = [{ category: '', variants: {} }, sofa({ seatHeight: '21' }), sofa()];
    const out = run(lines, {});
    expect(out.variants[0]).toEqual({});
    expect(out.variants[2]).toEqual({ seatHeight: '21' });
  });

  test('a restricted category set leaves everything else alone (the mobile surface)', () => {
    const lines: CascadeLine[] = [
      { category: 'mattress', variants: { seatHeight: '21' } },
      { category: 'mattress', variants: {} },
    ];
    expect(run(lines, {}, new Set(['sofa', 'bedframe'])).variants[1]).toEqual({});
    expect(run(lines, {}, null).variants[1]).toEqual({ seatHeight: '21' });
  });
});

describe("the sofa-only ruling", () => {
  test('CASCADE_CATEGORIES is sofa, and nothing else', () => {
    expect([...CASCADE_CATEGORIES]).toEqual(['sofa']);
  });

  test('a bedframe master does NOT force its followers', () => {
    const bed = (variants: Record<string, unknown> = {}): CascadeLine =>
      ({ category: 'bedframe', variants });
    const first = run([bed({ drawer: 'RIGHT' }), bed({}), bed({})], {}, CASCADE_CATEGORIES);
    expect(first.variants[1]).toEqual({});
    expect(first.variants[2]).toEqual({});
    const second = run(
      [bed({ drawer: 'RIGHT', gap: '14' }), bed({}), bed({})],
      first.masters,
      CASCADE_CATEGORIES,
    );
    expect(second.variants[1]).toEqual({});
    expect(second.variants[2]).toEqual({});
  });

  test('a sofa master still drives its followers — the rule it was kept for', () => {
    const out = run([sofa({ seatHeight: '21' }), sofa()], {}, CASCADE_CATEGORIES);
    expect(out.variants[1]).toEqual({ seatHeight: '21' });
  });

  test('the seed does not pre-fill a new bedframe line either', () => {
    const lines: CascadeLine[] = [
      { category: 'bedframe', variants: { drawer: 'RIGHT' } },
      { category: 'sofa', variants: { seatHeight: '21' } },
    ];
    expect(seedableMasterVariants(lines, CASCADE_CATEGORIES)).toEqual({
      sofa: { seatHeight: '21' },
    });
  });
});

describe('reference stability', () => {
  test('an unchanged line keeps its SAME variants object, so the form can bail out', () => {
    const master = sofa({ seatHeight: '21' });
    const follower = sofa({ seatHeight: '21' });
    const out = run([master, follower], { sofa: master.variants });
    expect(out.variants[0]).toBe(master.variants);
    expect(out.variants[1]).toBe(follower.variants);
  });

  test('the returned snapshot is what the next run diffs against', () => {
    const out = run([sofa({ seatHeight: '21' }), sofa()], {});
    expect(out.masters).toEqual({ sofa: { seatHeight: '21' } });
  });
});

describe('the seed helpers', () => {
  test('masterVariantsByCategory takes the FIRST line even when it is empty', () => {
    expect(masterVariantsByCategory([sofa(), sofa({ seatHeight: '21' })])).toEqual({ sofa: {} });
  });

  test('seedableMasterVariants skips an empty master — there is nothing to copy', () => {
    expect(seedableMasterVariants([sofa(), sofa({ seatHeight: "21" })], null)).toEqual({
      sofa: { seatHeight: '21' },
    });
  });

  test('seedFollowerVariants strips the never-inherited keys', () => {
    expect(seedFollowerVariants({ buildKey: 'B-1', remark: 'x', seatHeight: '21' })).toEqual({
      seatHeight: '21',
    });
  });

  test('seedFollowerVariants on nothing is an empty line, not a crash', () => {
    expect(seedFollowerVariants(undefined)).toEqual({});
    expect(seedFollowerVariants(null)).toEqual({});
  });
});

describe('followerVariants directly', () => {
  test('fills a blank string, not only a missing key', () => {
    expect(followerVariants({ seatHeight: '21' }, { seatHeight: '   ' }, { seatHeight: '21' }))
      .toEqual({ seatHeight: '21' });
  });
});

describe('sofa accessory follows the sofa colour/fabric only (owner 2026-09-22)', () => {
  const accessory = (variants: Record<string, unknown> = {}): CascadeLine =>
    ({ category: 'fabric_accessory', variants });

  test('takes the sofa master colour/fabric, never seat / leg / specials', () => {
    const lines = [
      sofa({ fabricCode: 'AMOR-12', colourId: 'c9', seatHeight: '21', legHeight: '4', specials: ['Piping'] }),
      accessory({}),
    ];
    const out = run(lines, {}, CASCADE_CATEGORIES);
    expect(out.variants[1]).toEqual({ fabricCode: 'AMOR-12', colourId: 'c9' });
    expect(out.variants[1]).not.toHaveProperty('seatHeight');
    expect(out.variants[1]).not.toHaveProperty('legHeight');
    expect(out.variants[1]).not.toHaveProperty('specials');
  });

  test('when the sofa colour changes, the accessory follows (master-latest-wins)', () => {
    let lines = [sofa({ fabricCode: 'AMOR-12' }), accessory({})];
    let out = run(lines, {}, CASCADE_CATEGORIES);
    expect(out.variants[1]).toEqual({ fabricCode: 'AMOR-12' });
    lines = [sofa({ fabricCode: 'COVE-13' }), accessory(out.variants[1]!)];
    out = run(lines, out.masters, CASCADE_CATEGORIES);
    expect(out.variants[1]).toEqual({ fabricCode: 'COVE-13' });
  });

  test('no sofa on the order -> the accessory is left untouched (same ref)', () => {
    const lines = [accessory({ fabricCode: 'OWN-1' })];
    const out = run(lines, {}, CASCADE_CATEGORIES);
    expect(out.variants[0]).toBe(lines[0]!.variants);
  });

  test('a hand-set contrast cover stands until the sofa colour moves again', () => {
    let lines = [sofa({ fabricCode: 'AMOR-12' }), accessory({})];
    let out = run(lines, {}, CASCADE_CATEGORIES);
    expect(out.variants[1]).toEqual({ fabricCode: 'AMOR-12' });
    lines = [sofa({ fabricCode: 'AMOR-12' }), accessory({ fabricCode: 'CONTRAST-9' })];
    out = run(lines, out.masters, CASCADE_CATEGORIES);
    expect(out.variants[1]).toEqual({ fabricCode: 'CONTRAST-9' });
  });
});
