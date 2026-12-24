import { useEffect } from 'react';
import { useChoice } from './ChoiceDialog';
import { registerVpBrandPrompt } from '../lib/vp-brand-prompt';

export function VpBrandPromptBridge() {
  const choose = useChoice();
  useEffect(() => {
    registerVpBrandPrompt(choose);
    return () => registerVpBrandPrompt(null);
  }, [choose]);
  return null;
}
