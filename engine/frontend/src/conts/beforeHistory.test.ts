/* What a record from before its history was kept says of itself (owner, 28 Dec 2026). Pinned: when it was entered, and that
   nobody's name was kept; the name of whoever posted or cancelled it, where the record has one; never the shared account's
   id; nothing that the history already says. */
import { describe, expect, test } from 'vitest';
import { beforeHistory } from './beforeHistory';

const SHARED = '00000000-0000-4000-8000-000000000001';
const BILL = {
  created_at: '2026-11-05T02:32:00Z', posted_at: '2026-11-05T02:40:00Z', posted_by: 'Aina', cancelled_at: '2026-11-06T01:00:00Z', cancelled_by: 'Ben',
};
const rows = (...actions: string[]) => actions.map((action) => ({ action }));

describe('a record from before its history was kept', () => {
  test('newest first: who cancelled and posted it, and that who entered it was not recorded', () => {
    expect(beforeHistory(BILL, [])).toEqual([
      'Cancelled on 06/11/2026 09:00 by Ben.', 'Posted on 05/11/2026 10:40 by Aina.', 'Entered on 05/11/2026 10:32. Who entered it was not recorded.',
    ]);
  });

  test('a journal keeps no name at all, and a draft was never posted', () => {
    expect(beforeHistory({ created_at: '2026-11-05T02:32:00Z', posted_at: '2026-11-05T02:40:00Z' }, [])).toEqual([
      'Posted on 05/11/2026 10:40. Who posted it was not recorded.', 'Entered on 05/11/2026 10:32. Who entered it was not recorded.',
    ]);
    expect(beforeHistory({ created_at: '2026-11-05T02:32:00Z', posted_at: null }, [])).toEqual(['Entered on 05/11/2026 10:32. Who entered it was not recorded.']);
  });

  test('stamped with an id instead of a name: not recorded either', () => {
    expect(beforeHistory({ created_at: null, posted_at: '2026-11-05T02:40:00Z', posted_by: SHARED }, [])).toEqual([
      'Posted on 05/11/2026 10:40. Who posted it was not recorded.', 'Entered. Who entered it was not recorded.',
    ]);
  });
});

describe('what the history says itself is not said twice', () => {
  test('changed and cancelled since: only what came before', () => {
    expect(beforeHistory(BILL, rows('CANCEL', 'UPDATE'))).toEqual(['Posted on 05/11/2026 10:40 by Aina.', 'Entered on 05/11/2026 10:32. Who entered it was not recorded.']);
    expect(beforeHistory(BILL, rows('CANCEL', 'POST'))).toEqual(['Entered on 05/11/2026 10:32. Who entered it was not recorded.']);
  });

  test('entered since: nothing to add', () => {
    expect(beforeHistory(BILL, rows('CREATE'))).toEqual([]);
    expect(beforeHistory(BILL, rows('CANCEL', 'POST', 'CREATE'))).toEqual([]);
  });
});
