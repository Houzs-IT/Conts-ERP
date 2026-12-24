import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { markWorkspaceOpenIntent } from '../../../lib/workspaceTabs';
import css from './FinanceDocLink.module.css';

export type FinanceDocKind = 'PV' | 'API' | 'PI';

export const financeDocHref = (kind: FinanceDocKind, id: string): string => {
  switch (kind) {
    case 'PV': return `/scm/payment-vouchers/${encodeURIComponent(id)}`;
    case 'PI': return `/scm/purchase-invoices/${encodeURIComponent(id)}`;
    default: return `/scm/ap-invoices/${encodeURIComponent(id)}`;
  }
};

export const journalEntryHref = (jeNo: string, entryDate: string): string =>
  `/scm/accounting?tab=je&from=${entryDate.slice(0, 10)}&to=${entryDate.slice(0, 10)}&entry=${encodeURIComponent(jeNo)}`;

export function FinanceDocLink({ to, children, className, onOpen }: { to: string; children: string; className?: string; onOpen?: () => void }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      onOpen?.();
      markWorkspaceOpenIntent(true);
    }
  };
  return (
    <Link to={to} className={className ? `${css.docLink} ${className}` : css.docLink} title={`Open ${children} in a new tab`}
      onClick={onClick} onDoubleClick={(e) => e.stopPropagation()}>
      {children}
    </Link>
  );
}
