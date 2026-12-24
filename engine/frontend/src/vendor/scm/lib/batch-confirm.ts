import { useState } from 'react';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { writeFailed } from './mutation-error';
import { useConfirm } from '../components/ConfirmDialog';
import { useNotify } from '../components/NotifyDialog';

export type ConfirmOutcome = {
  done: string[];
  warned: Array<{ doc: string; reason: string }>;
  failed: Array<{ doc: string; reason: string }>;
};

export async function confirmInTurn<R>(
  rows: readonly R[],
  docOf: (r: R) => string,
  post: (r: R) => Promise<string | null>,
  onStart: (n: number) => void = () => {},
): Promise<ConfirmOutcome> {
  const out: ConfirmOutcome = { done: [], warned: [], failed: [] };
  for (const [i, r] of rows.entries()) {
    onStart(i + 1);
    try {
      const problem = await post(r);
      out.done.push(docOf(r));
      if (problem) out.warned.push({ doc: docOf(r), reason: problem });
    } catch (e) {
      out.failed.push({ doc: docOf(r), reason: e instanceof Error ? e.message : 'Something went wrong.' });
    }
  }
  return out;
}

export function confirmSummary(noun: string, o: ConfirmOutcome): { title: string; body: string; tone: 'info' | 'error' } {
  const title = `${o.done.length} of ${o.done.length + o.failed.length} confirmed`;
  if (o.failed.length === 0 && o.warned.length === 0) return { title, body: `Every ticked ${noun} is confirmed.`, tone: 'info' };
  const parts: string[] = [];
  if (o.failed.length > 0) parts.push(`Not confirmed (still a draft):\n${o.failed.map((f) => `${f.doc}: ${f.reason}`).join('\n')}`);
  if (o.warned.length > 0) parts.push(`Confirmed, but check:\n${o.warned.map((f) => `${f.doc}: ${f.reason}`).join('\n')}`);
  return { title, body: parts.join('\n\n'), tone: 'error' };
}

type Spec<R> = {
  noun: string;
  body: string;
  pathOf: (r: R) => string;
  docOf: (r: R) => string;
  problemOf: (res: unknown) => string | null;
  afterEach?: (r: R) => void;
  refresh: QueryKey[];
  onDone: () => void;
};

export function useBatchConfirm<R>(spec: Spec<R>) {
  const qc = useQueryClient();
  const askConfirm = useConfirm();
  const notify = useNotify();
  const [progress, setProgress] = useState({ at: 0, of: 0 });
  const run = useMutation({
    mutationFn: (rows: R[]) => confirmInTurn(
      rows,
      spec.docOf,
      async (r) => {
        const problem = spec.problemOf(await authedFetch<unknown>(spec.pathOf(r), { method: 'PATCH' }));
        spec.afterEach?.(r);
        return problem;
      },
      (at) => setProgress({ at, of: rows.length }),
    ),
    onSuccess: async (o) => {
      for (const queryKey of spec.refresh) void qc.invalidateQueries({ queryKey });
      spec.onDone();
      await notify(confirmSummary(spec.noun, o));
    },
    onError: writeFailed,
  });
  const confirm = async (rows: R[]) => {
    if (rows.length === 0) return;
    const many = rows.length === 1 ? spec.noun : `${spec.noun}s`;
    if (await askConfirm({ title: `Confirm ${rows.length} ${many}?`, body: spec.body, confirmLabel: `Confirm ${rows.length}` })) run.mutate(rows);
  };
  return { confirm, confirming: run.isPending, progressLabel: `Confirming ${progress.at} of ${progress.of}…` };
}
