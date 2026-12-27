// What a PO or a goods receipt says it is for (chew, 16 Dec 2026: "per item line 可能多个project呢？"; migration 0491). Pinned:
//   1. each line carries the project it is for;
//   2. the document is for the project all its lines are for; its own only speaks when they differ or it has none;
//   3. a document whose lines carry no project (a delivery order) answers as before.
// Which project a line is for is the view's rule: tests-pg/poLineProjects.pg.test.ts.
import { describe, expect, it } from 'vitest';
import type { Db } from '../../services/renovation/load';
import { readRenoDocInfo, type RenoDocKind } from './renovation-doc-flow';

const PROJECTS: Record<number, { code: string; name: string; building?: string; unit_no?: string }> = {
  7: { code: 'RN-2612-007', name: 'BLOSSOM' }, 8: { code: 'RN-2612-008', name: 'CEDAR' },
  9: { code: 'RN-2612-009', name: 'SO - ASTER HILL B16-15 MR LIMA', building: 'ASTER HILL', unit_no: 'B16-15' },
};
const line = (id: string, projectId?: number | null) => ({
  id, room: null, category_group: null, sub_category: null,
  ...(projectId === undefined ? {} : { project_id: projectId, project_code: projectId ? PROJECTS[projectId]!.code : null, project_name: projectId ? PROJECTS[projectId]!.name : null }),
});

const read = (kind: RenoDocKind, own: number | null, lines: ReturnType<typeof line>[]) => {
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        first: () => Promise.resolve(sql.includes('FROM projects') ? PROJECTS[Number(args[0])] ?? null
          : { project_id: own, building: null, unit_no: null, so_doc_no: null, category_group: null, sub_category: null }),
        all: () => Promise.resolve({ results: /SELECT DISTINCT/.test(sql) ? [] : lines }),
      }),
    }),
  } as unknown as Db;
  return readRenoDocInfo(db, kind, 'doc-1', '');
};

describe('a document’s project', () => {
  it('is the one its lines are for, whatever the PO itself names', async () => {
    const out = await read('po', null, [line('a', 8), line('b', 8)]);
    expect(out?.info).toMatchObject({ projectId: 8, projectCode: 'RN-2612-008', projectName: 'CEDAR' });
    expect(out?.lines.a.project).toEqual({ id: 8, code: 'RN-2612-008', name: 'CEDAR' });
    expect((await read('gr', 7, [line('a', 8)]))?.info?.projectId).toBe(8);
  });

  it('is the PO’s own when the lines differ, each saying its own, or when there are none', async () => {
    const out = await read('po', 7, [line('a', 7), line('b', 8), line('c', null)]);
    expect(out?.info?.projectId).toBe(7);
    expect(Object.values(out!.lines).map((l) => l.project?.code ?? null)).toEqual(['RN-2612-007', 'RN-2612-008', null]);
    expect((await read('po', 7, []))?.info?.projectId).toBe(7);
  });

  it('is titled by building and unit, or by its name when it has neither', async () => {
    expect((await read('po', 9, []))?.info).toMatchObject({ projectName: 'SO - ASTER HILL B16-15 MR LIMA', projectTitle: 'ASTER HILL B16-15', building: '', unitNo: '' });
    expect((await read('po', 7, []))?.info?.projectTitle).toBe('BLOSSOM');
  });

  it('is its own on a document whose lines carry none', async () => {
    const out = await read('do', 7, [line('a')]);
    expect(out?.info?.projectId).toBe(7);
    expect(out?.lines.a).toEqual({ room: '', categoryGroup: '', subCategory: '' });
  });
});
