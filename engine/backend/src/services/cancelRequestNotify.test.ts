import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../types';

const holders = vi.fn(async (_env: unknown, perm: string) => {
  if (perm.endsWith('approve_l1')) return [21, 22];
  if (perm.endsWith('approve_l2')) return [31];
  return [];
});
const posted = vi.fn(async (_env: unknown, _opts: unknown) => undefined);
vi.mock('./permissionHolders', () => ({ usersHoldingPermission: (...a: unknown[]) => holders(...(a as [unknown, string])) }));
vi.mock('./personalNotice', () => ({ postPersonalNotice: (env: unknown, opts: unknown) => posted(env, opts) }));

const { CANCEL_APPROVE_PERM, notifyCancelRequest } = await import('./cancelRequestNotify');
const { CANCEL_APPROVE_KEY } = await import('../scm/shared/document-cancel');

const env = {} as Env;
const base = { docType: 'SO' as const, docNumber: 'SO-1', reason: 'Customer cancelled', companyId: 1, requesterUserId: 11, requesterName: 'Amy' };

beforeEach(() => { holders.mockClear(); posted.mockClear(); });

describe('cancelRequestNotify', () => {
  it('holds the same permission keys as the gate', () => {
    expect(CANCEL_APPROVE_PERM).toEqual(CANCEL_APPROVE_KEY);
  });

  it('a Sales Order tells nobody, at any step', async () => {
    for (const event of ['raised', 'level1', 'approved'] as const) {
      await notifyCancelRequest(env, event, { ...base, actorUserId: 11 });
    }
    expect(holders).not.toHaveBeenCalled();
    expect(posted).not.toHaveBeenCalled();
  });

  it('a Purchase Order tells nobody, at any step', async () => {
    for (const event of ['raised', 'level1', 'approved'] as const) {
      await notifyCancelRequest(env, event, { ...base, docType: 'PO', docNumber: 'PO-7', actorUserId: 11 });
    }
    expect(holders).not.toHaveBeenCalled();
    expect(posted).not.toHaveBeenCalled();
  });

  it('a Delivery Order tells nobody, at any step', async () => {
    for (const event of ['raised', 'level1', 'approved'] as const) {
      await notifyCancelRequest(env, event, { ...base, docType: 'DO', docNumber: 'DO-7', actorUserId: 11 });
    }
    expect(holders).not.toHaveBeenCalled();
    expect(posted).not.toHaveBeenCalled();
  });

  it('approved / rejected → the requester only, never about their own action', async () => {
    await notifyCancelRequest(env, 'approved', { ...base, actorUserId: 31, actorName: 'Cara' });
    expect(posted.mock.calls[0]![1]).toMatchObject({ userIds: [11], title: expect.stringContaining('approved') });
    await notifyCancelRequest(env, 'rejected', { ...base, reason: 'Already in production', actorUserId: 21 });
    expect(posted.mock.calls[1]![1]).toMatchObject({ userIds: [11], body: expect.stringContaining('Already in production') });
    await notifyCancelRequest(env, 'rejected', { ...base, actorUserId: 11 });
    expect(posted).toHaveBeenCalledTimes(2);
  });

  it('never throws', async () => {
    holders.mockRejectedValueOnce(new Error('D1 down'));
    await expect(notifyCancelRequest(env, 'raised', base)).resolves.toBeUndefined();
    expect(posted).not.toHaveBeenCalled();
  });
});
