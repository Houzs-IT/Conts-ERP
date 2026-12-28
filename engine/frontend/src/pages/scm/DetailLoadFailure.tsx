/* The banner a document detail page shows when it has no record to render.
   A real 404 says "not found"; any other failure says it could not load, gives
   the reason, and offers Retry (lib/loadFailure.ts says why the two differ).
   Conts: a record not found is forgotten by the tab that remembered it, so the list's address opens the list again
   (experience walk W8-42: /sales/orders kept reopening a sales order that did not exist), and the words say what
   happened instead of "Please refresh", which cannot help. */

import { useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../../components/Button';
import { classifyLoadFailure } from '../../lib/loadFailure';
import { forgetMissingWorkspacePage } from '../../lib/workspaceTabs';
import { tellMissing } from '../../conts/embed';
import styles from './SalesOrderDetail.module.css';

export function DetailLoadFailure({
  noun,
  error,
  onRetry,
  retrying,
}: {
  /** Sentence-case document name, e.g. "Purchase order". */
  noun: string;
  /** The detail query's error, or null when it succeeded with no record. */
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
}) {
  const f = classifyLoadFailure(error);
  const notFound = f.kind === 'not-found';
  useEffect(() => {
    if (!notFound) return;
    forgetMissingWorkspacePage(`${window.location.pathname}${window.location.search}`);
    tellMissing();
  }, [notFound]);
  if (f.kind === 'not-found') {
    return (
      <div className={styles.bannerWarn} role="alert">
        <strong>This {noun.toLowerCase()} was not found.</strong>
        <span>It may have been deleted.</span>
      </div>
    );
  }
  return (
    <div className={styles.bannerWarn} role="alert">
      <strong>Could not load this {noun.toLowerCase()}.</strong>
      <span>{f.reason}</span>
      <span>This does not mean it was deleted. Check the connection and try again.</span>
      <div>
        <Button variant="secondary" onClick={onRetry} disabled={retrying} icon={<RefreshCw size={14} className={retrying ? 'animate-spin' : undefined} />}>
          {retrying ? 'Retrying…' : 'Retry'}
        </Button>
      </div>
    </div>
  );
}
