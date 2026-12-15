// The AI Connector write framework, for a system to plug its adapter into (Conts: ../write-conts/adapter.ts). Nothing
// in this folder imports code from outside it, so another engine (Carres) takes the folder unchanged.
export * from "./types";
export { catalogCounts, catalogDrift, checkBody, fillPattern, parsePattern, routeKey, writeRoutesOf } from "./catalog";
export { classifyRoute, type TierRules } from "./classify";
export { DAILY_WRITE_LIMIT, dailyLimitRefusal } from "./limits";
export { MCP_PERMIT_HEADER, grantWritePermit, sha256Hex, takeWritePermit, writePermitDecision } from "./permit";
export { HIGH_SWITCH, MAIN_SWITCH, cancelAction, approveInApp, confirmAction, entryById, listAwaitingApprovals, rejectInApp, listWriteActions, moduleSwitch, proposeChange, switchRefusal, switchesFor } from "./flow";
export { callWriteTool, isWriteTool, writeToolDefs } from "./tools";
export { PROPOSAL_TTL_MS } from "./store";
