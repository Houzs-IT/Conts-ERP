import { enqueueEdit, type AcRetiredLine } from './autocount-outbox';
import { activeCompanyId } from './companyScope';

export async function queueAcGrnEdit(
  c: any,
  sb: any,
  id: string,
  retire: AcRetiredLine[] = [],
  newLineIds: string[] = [],
): Promise<void> {
  await enqueueEdit(sb, {
    companyId: activeCompanyId(c),
    docType: 'GR',
    docId: id,
    retire, newLineIds,
    createdBy: c.get('houzsUser')?.id ?? null,
  });
}
