import { useEffect, useRef, type MutableRefObject } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { consumedAddLine, wantsAddLine } from './add-line-handoff';

export type AddLineHandoffTarget = {
  enabled: boolean;
  onTrigger: () => void;
};

export function useAddLineHandoff(): MutableRefObject<AddLineHandoffTarget> {
  const target = useRef<AddLineHandoffTarget>({ enabled: false, onTrigger: () => {} });
  const fired = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!wantsAddLine(location.hash)) { fired.current = false; return; }
    if (fired.current) return;
    if (!target.current.enabled) return;
    fired.current = true;
    target.current.onTrigger();
    navigate(consumedAddLine(`${location.pathname}${location.search}`), { replace: true });
  });

  return target;
}
