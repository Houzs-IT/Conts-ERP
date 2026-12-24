import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { markWorkspaceOpenIntent } from "./workspaceTabs";

export function useOpenDocInTab(): (path: string) => void {
  const navigate = useNavigate();
  return useCallback(
    (path: string) => {
      markWorkspaceOpenIntent(true);
      navigate(path);
    },
    [navigate],
  );
}
