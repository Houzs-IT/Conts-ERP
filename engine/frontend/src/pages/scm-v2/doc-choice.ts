import { useCallback, useState } from 'react';
import { useOpenDocInTab } from '../../lib/openDocInTab';
import type { DocChoice, DocChoicePrompt } from '../../components/scm-v2/DocumentRelationshipMapModal';

export type DocChoiceApi = {
  choice: DocChoicePrompt | null;
  openChoice: (prompt: DocChoicePrompt) => void;
  closeChoice: () => void;
  pickChoice: (doc: DocChoice) => void;
};

export function useDocChoice(): DocChoiceApi {
  const openDoc = useOpenDocInTab();
  const [choice, setChoice] = useState<DocChoicePrompt | null>(null);
  const openChoice = useCallback((prompt: DocChoicePrompt) => setChoice(prompt), []);
  const closeChoice = useCallback(() => setChoice(null), []);
  const pickChoice = useCallback(
    (doc: DocChoice) => {
      setChoice(null);
      openDoc(doc.to);
    },
    [openDoc],
  );
  return { choice, openChoice, closeChoice, pickChoice };
}
