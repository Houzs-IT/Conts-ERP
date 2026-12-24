import { api } from "../api/client";
import { useQuery } from "../hooks/useQuery";

export interface AcHostLogResponse {
  ok: boolean;
  path: string | null;
  exists: boolean | null;
  lines: string[];
}

export const AC_HOST_LOG_LINES = 400;

export async function fetchAcHostLog(
  lines: number,
  onlyErrors: boolean,
): Promise<AcHostLogResponse> {
  const qs = `?lines=${encodeURIComponent(String(lines))}${onlyErrors ? "&onlyErrors=1" : ""}`;
  return api.get<AcHostLogResponse>(`/api/scm/autocount-outbox/host-log${qs}`);
}

export function useAcHostLog(lines: number, onlyErrors: boolean, enabled: boolean) {
  return useQuery<AcHostLogResponse>(
    "/api/scm/autocount-outbox/host-log",
    () => fetchAcHostLog(lines, onlyErrors),
    [lines, onlyErrors],
    { staleTime: 15_000, enabled },
  );
}

export type AcHostLogTone = "answer" | "bad" | "note";

export interface AcHostLogFinding {
  line: string;
  tone: AcHostLogTone;
  meaning: string;
}

const RULES: ReadonlyArray<{ needle: string; tone: AcHostLogTone; meaning: string }> = [
  {
    needle: "valid-transfer-item check: AutoCount kept FEWER rows",
    tone: "answer",
    meaning:
      "AutoCount refused some of the lines this document tried to take. The shortfall IS the invalid transfer item — the line beneath this one says how many of how many survived.",
  },
  {
    needle: "valid-transfer-item check THREW",
    tone: "answer",
    meaning:
      "AutoCount's own validator refused this whole set of lines outright, before any document was created. Its words follow on the same line.",
  },
  {
    needle: "valid-transfer-item check: returned NULL",
    tone: "bad",
    meaning:
      "AutoCount's validator answered nothing at all for these lines — neither an acceptance nor a refusal.",
  },
  {
    needle: "valid-transfer-item check:",
    tone: "note",
    meaning: "AutoCount was asked which of the lines it will accept. This is its count.",
  },
  {
    needle: "WARNING: the target has NO",
    tone: "answer",
    meaning:
      "The document being built carries no customer or supplier account. On the sales side this is a PROVEN cause of `Invalid transfer item.`",
  },
  {
    needle: "before transfer = []",
    tone: "bad",
    meaning: "The account was never applied to the target — it is empty at the moment the transfer runs.",
  },
  {
    needle: "SDK EVENT",
    tone: "note",
    meaning: "AutoCount raised one of its own dialogs. Nobody was there to answer it, so it was recorded instead.",
  },
  {
    needle: " refused: ",
    tone: "bad",
    meaning: "The transfer was refused. This line carries the exception type as well as the message.",
  },
  {
    needle: "NOT FOUND in",
    tone: "answer",
    meaning: "A line key the ERP sent is on no row in the account book at all.",
  },
  {
    needle: "falling back to AddPartialTransferDetail",
    tone: "note",
    meaning:
      "The documented transfer call could not be used, so the older by-line call was used instead. The reason is in brackets.",
  },
];

export function acHostLogFindings(lines: readonly string[]): AcHostLogFinding[] {
  const out: AcHostLogFinding[] = [];
  for (const line of lines) {
    const rule = RULES.find((r) => line.includes(r.needle));
    if (rule) out.push({ line, tone: rule.tone, meaning: rule.meaning });
  }
  return out;
}

export const AC_HOST_LOG_NOTHING_LIFTED =
  "Nothing in this stretch of the log matched a known pattern. The full tail is below — ask for more lines if the failure you are chasing is older than it.";

export const AC_HOST_LOG_MISSING =
  "The AutoCount service answered, but it has no log file to read. It writes one as soon as it next does any work.";

export const AC_HOST_LOG_UNREACHABLE =
  "The office machine did not answer. That is the same tunnel every document goes through, so nothing is reaching AutoCount right now either.";

export const AC_HOST_LOG_TITLE = "What the office machine said";
export const AC_HOST_LOG_BLURB =
  "The AutoCount service keeps its own log on the office PC. When a document is refused with words that name nothing, the reason is usually here — including which line AutoCount itself would not take.";
export const AC_HOST_LOG_OPEN = "Read the log";
export const AC_HOST_LOG_BUSY = "Reading";
