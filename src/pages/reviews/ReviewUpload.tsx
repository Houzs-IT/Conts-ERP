import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { api } from '../../lib/api';
import { csvObjects } from '../../lib/sheets';
import { readAirbnbReviews, type KpiImportResult } from '../../lib/cleanerKpi';
import { plural, count } from '../../lib/format';
import { useKpiWrite } from './cleaner-kpi/useKpiWrite';

export interface ReviewUpload {
  fileInput: ReactNode;
  pickFile: () => void;
  isSending: boolean;
  failure: string | null;
  outcome: KpiImportResult | null;
  clearOutcome: () => void;
}

async function readFileText(file: File): Promise<string> {
  try {
    return await file.text();
  } catch {
    throw new Error('That file could not be opened. Close it in Excel, then choose it again.');
  }
}

export function useReviewUpload(onImported: () => void): ReviewUpload {
  const inputRef = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<KpiImportResult | null>(null);
  const write = useKpiWrite();

  const sendFile = async (file: File): Promise<void> => {
    const { header, rows } = csvObjects(await readFileText(file));
    const airbnbFile = readAirbnbReviews(header, rows);
    if (!airbnbFile.ok) throw new Error(airbnbFile.error);
    const imported = await api.post<KpiImportResult>('/reviews/cleaner-kpi/import', { reviews: airbnbFile.reviews });
    setOutcome(imported);
    onImported();
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setOutcome(null);
    void write.run('upload', () => sendFile(file));
  };

  return {
    fileInput: <input ref={inputRef} type="file" accept=".csv,text/csv" onChange={handleFile} className="hidden" aria-hidden />,
    pickFile: () => inputRef.current?.click(),
    isSending: write.busyKey !== null,
    failure: write.failure?.message ?? null,
    outcome,
    clearOutcome: () => setOutcome(null),
  };
}

export function ReviewUploadOutcome({ outcome, onOpenCleaners, onClose }: { outcome: KpiImportResult; onOpenCleaners: () => void; onClose: () => void }) {
  return (
    <div role="status" className="rounded-card border border-solid border-line bg-card p-4 flex flex-col gap-1 min-w-0">
      <b className="text-copy">{plural(outcome.read, 'review')} read</b>
      <p className="m-0 text-copy text-muted-ink">
        {count(outcome.added)} new, {count(outcome.updated)} updated in All reviews. For the cleaner KPI: {count(outcome.matched)} matched to a cleaner, {count(outcome.needsCleaner)} {outcome.needsCleaner === 1 ? 'needs' : 'need'} a cleaner.
        {outcome.skippedApproved > 0 && ` ${count(outcome.skippedApproved)} skipped because the month is approved.`}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" className="max-md:!h-11" onClick={onOpenCleaners}>Open cleaner KPI</Button>
        <Button size="sm" variant="tertiary" className="max-md:!h-11" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}
