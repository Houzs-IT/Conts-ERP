import { reportClientError } from '../../../lib/errorReporter';

export type ScanLearningSkip = 'not-from-scan' | 'no-sample-id' | 'no-ai-original';

export function reportScanLearningSkipped(reason: ScanLearningSkip, surface: 'mobile' | 'desktop'): void {
  if (reason === 'not-from-scan') return;
  reportClientError(
    new Error(`scan learning skipped: ${reason}`),
    `scan-learning/${surface}`,
  );
}

export async function postScanLearningSample(
  fetcher: (path: string, init: { method: string; body: string }) => Promise<unknown>,
  sampleId: string,
  body: unknown,
  surface: 'mobile' | 'desktop',
): Promise<void> {
  try {
    await fetcher(`/scan-so/samples/${sampleId}/confirm`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (err) {
    reportClientError(err, `scan-learning/${surface}/confirm-failed`);
  }
}
