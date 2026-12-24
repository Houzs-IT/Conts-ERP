import { useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Button } from '../../components/Button';
import { useToast } from '../../hooks/useToast';
import { refusalOf, renoSend, type QuotationHead } from '../../lib/renovation/api';
import { serviceConfirm } from '../../vendor/scm/lib/dialog-service';

interface DeleteRecordButtonProps {
  recordNo: string;
  noun: 'quotation' | 'package';
  consequence: string;
  path: string;
  onDeleted: () => void;
  onError: (message: string) => void;
}

export function DeleteRecordButton({ recordNo, noun, consequence, path, onDeleted, onError }: DeleteRecordButtonProps): ReactElement {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async (): Promise<void> => {
    const isConfirmed = await serviceConfirm({
      title: `Delete ${recordNo}?`,
      body: `${consequence} This cannot be undone.`,
      confirmLabel: `Delete ${noun}`,
      danger: true,
    });
    if (!isConfirmed) return;
    setIsDeleting(true);
    try {
      await renoSend(path, 'DELETE');
    } catch (error) {
      setIsDeleting(false);
      onError(refusalOf(error).message);
      return;
    }
    toast.success(`${recordNo} deleted.`);
    onDeleted();
    void queryClient.invalidateQueries({ queryKey: ['reno'], refetchType: 'none' });
    void queryClient.invalidateQueries({ queryKey: ['reno', `${noun}s`] });
  };

  return (
    <Button variant="danger" icon={<Trash2 size={15} />} disabled={isDeleting} onClick={() => void handleDelete()}>
      {isDeleting ? 'Deleting…' : 'Delete'}
    </Button>
  );
}

export function DeleteQuotationButton({ quotation, docNo, onDeleted, onError }: {
  quotation: Pick<QuotationHead, 'id' | 'version' | 'currentRev'>;
  docNo: string;
  onDeleted: () => void;
  onError: (message: string) => void;
}): ReactElement {
  const consequence = quotation.currentRev > 1
    ? `All ${quotation.currentRev} revisions will be deleted, including any the customer already received.`
    : 'This quotation and its lines will be deleted.';
  return (
    <DeleteRecordButton recordNo={docNo} noun="quotation" consequence={consequence}
      path={`/quotations/${quotation.id}?version=${quotation.version}`} onDeleted={onDeleted} onError={onError} />
  );
}
