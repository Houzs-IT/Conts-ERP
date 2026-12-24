import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { NotifyProvider, useNotify } from '../../vendor/scm/components/NotifyDialog';
import { ConfirmProvider, useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { PromptProvider } from '../../vendor/scm/components/PromptDialog';
import { ChoiceProvider } from '../../vendor/scm/components/ChoiceDialog';
import { VpBrandPromptBridge } from '../../vendor/scm/components/VpBrandPromptBridge';
import { PrintChainProvider } from '../../components/scm-v2/PrintChainProvider';
import { registerDialogService } from '../../vendor/scm/lib/dialog-service';
import { rememberScmListReturn } from '../../lib/scmListReturn';
import { prefetchDocCreate } from '../../lib/prefetch-routes';
import { loadDocLetterhead } from '../../lib/renovation/api';
import { CategoryMasterSync } from '../../vendor/scm/lib/renovation-catalog-queries';

function DialogServiceBridge() {
  const notify = useNotify();
  const confirm = useConfirm();
  useEffect(() => {
    registerDialogService({ confirm, notify });
  }, [confirm, notify]);
  return null;
}

function ScmListReturnTracker() {
  const location = useLocation();
  useEffect(() => {
    rememberScmListReturn(location.pathname, location.search);
    prefetchDocCreate(location.pathname);
  }, [location.pathname, location.search]);
  return null;
}

export function Scm2990Shell({ children }: { children: ReactNode }) {
  useEffect(() => { void loadDocLetterhead(); }, []);
  return (
    <NotifyProvider>
      <ConfirmProvider>
        <PromptProvider>
          <ChoiceProvider>
            <PrintChainProvider>
            <DialogServiceBridge />
            <VpBrandPromptBridge />
            <ScmListReturnTracker />
            <CategoryMasterSync />
            <div className="scm2990 max-w-full [overflow-x:clip]">{children}</div>
            </PrintChainProvider>
          </ChoiceProvider>
        </PromptProvider>
      </ConfirmProvider>
    </NotifyProvider>
  );
}

export default Scm2990Shell;
