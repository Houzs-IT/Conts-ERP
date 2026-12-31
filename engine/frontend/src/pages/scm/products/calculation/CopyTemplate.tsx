import { useState, type ReactElement } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { useConfirm } from '../../../../vendor/scm/components/ConfirmDialog';
import { REPLACE_INPUTS_QUESTION, type FormulaTemplate } from './calculationDraft';
import { BUTTON_CLASS } from './fields';

const TEMPLATE_LIST_ID = 'calculation-templates';

export function CopyTemplate({ templates, willReplace, onCopy }: {
  templates: readonly FormulaTemplate[];
  willReplace: boolean;
  onCopy: (template: FormulaTemplate) => void;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const askConfirm = useConfirm();
  const copyTemplate = async (template: FormulaTemplate): Promise<void> => {
    if (willReplace && !await askConfirm(REPLACE_INPUTS_QUESTION)) return;
    setIsOpen(false);
    onCopy(template);
  };
  return (
    <>
      <Button type="button" variant="secondary" className={BUTTON_CLASS} aria-expanded={isOpen} aria-controls={TEMPLATE_LIST_ID} onClick={() => setIsOpen(!isOpen)}>
        <Copy size={14} strokeWidth={1.75} /> Copy template
      </Button>
      {isOpen && (
        <div id={TEMPLATE_LIST_ID} role="group" aria-label="Templates" className="flex basis-full flex-col overflow-hidden rounded-md border border-border">
          {templates.map((template) => (
            <button
              key={template.templateKey} type="button"
              className="min-h-11 min-w-0 break-words border-b border-border px-3 py-1.5 text-left last:border-b-0 hover:bg-surface-2"
              onClick={() => void copyTemplate(template)}
            >
              <strong className="block text-[13px] font-semibold text-ink">{template.name}</strong>
              <span className="block text-[12px] text-ink-secondary">{template.text}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
