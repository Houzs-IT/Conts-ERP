import { useState } from "react";
import { ListSkeleton } from "../../components/Skeleton";
import { useQuery } from "../../hooks/useQuery";
import { api } from "../../api/client";
import { AiApprovalsSection, AiAppsSection } from "../AiActions";
import { AiActionSwitches } from "./AiActionSwitches";
import { SwitchHistory } from "./SwitchHistory";
import { SETTINGS_PATH, type ActionsState } from "./aiConnectorKit";

/* Conts: Settings > AI Connector for the Dream Crafter AI Connector, the one layout every system shares (owner, 14 Dec
   2026; houzs-hub docs/ai-connector-page-spec.md), top to bottom: "Allow AI actions" (the main switch, Turn all on / off), "AI write actions" (one row per module, then High-risk actions), "AI actions waiting for your
   approval", "Your connected AI apps" (the person's own, with Disconnect) and "Change history". Settings is already settings.manage only, the same permission every switch route
   checks (backend src/conts/mcp/write-conts/settings-route.ts). */

interface AiConnectorSettings {
  actions: ActionsState;
}

export function AiConnectorTab() {
  const q = useQuery<AiConnectorSettings>(SETTINGS_PATH, () => api.get(SETTINGS_PATH));
  const [tick, setTick] = useState(0);
  const reload = () => {
    q.reload();
    setTick((t) => t + 1);
  };
  return (
    <div className="space-y-4">
      {q.loading && !q.data && <ListSkeleton rows={4} />}
      {q.error && !q.data && (
        <p role="alert" className="text-[12px] text-err">
          {q.error}
        </p>
      )}
      {q.data && <AiActionSwitches a={q.data.actions} reload={reload} />}
      <AiApprovalsSection />
      <AiAppsSection />
      <SwitchHistory tick={tick} />
    </div>
  );
}
