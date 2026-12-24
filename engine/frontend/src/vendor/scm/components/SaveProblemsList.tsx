import type { ReactNode } from 'react';
import { parseSaveProblems, type SaveProblem } from '../lib/authed-fetch';

export function SaveProblemsList({ problems }: { problems: SaveProblem[] }) {
  return (
    <ul style={{ textAlign: 'left', margin: '4px 0 0', paddingLeft: 18, lineHeight: 1.5 }}>
      {problems.map((p, i) => (
        <li key={`${p.code}-${p.line ?? ''}-${p.field ?? ''}-${i}`}>{p.message}</li>
      ))}
    </ul>
  );
}

export function saveProblemsTitle(count: number): string {
  return count === 1
    ? 'This needs fixing before saving'
    : `${count} things need fixing before saving`;
}

export async function notifySaveProblems(
  notify: (opts: { title: string; body?: ReactNode; tone?: 'info' | 'error' }) => Promise<void>,
  err: unknown,
  onOther: (message: string) => void,
  genericMessage = 'Something went wrong.',
): Promise<void> {
  const problems = parseSaveProblems((err as { body?: string } | undefined)?.body);
  if (problems && problems.length > 0) {
    await notify({
      title: saveProblemsTitle(problems.length),
      body: <SaveProblemsList problems={problems} />,
      tone: 'error',
    });
    return;
  }
  onOther(err instanceof Error ? err.message : genericMessage);
}
