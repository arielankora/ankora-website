// Phase 13 (MCP server, docs/adr/0005): turning a domain error into
// something the *model* can act on.
//
// The Server Actions in app/(product)/app/**/actions.ts each carry a
// `friendlyError()` that maps these same error classes to Hebrew strings
// for a human staring at a screen ("אין לך הרשאה לבצע פעולה זו."). That is
// right for a screen and wrong here, for two reasons: a dead-end sentence
// gives Claude nothing to do next, and the Hebrew is aimed at a reader who
// can already see the surrounding UI state that the model cannot.
//
// So this module maps by `err.name` rather than `instanceof`. That keeps
// the file pure - no `server-only`, no Prisma, no import of
// lib/app-domain/time-entries.ts - which is what lets
// tests/unit/mcp/errors.test.ts run it directly. It also survives the
// class being re-exported or wrapped somewhere in between, which
// `instanceof` does not.
import { noteUnexpectedToolError } from "@/lib/mcp/tool-context";
import { DomainError } from "@/lib/domain-error";
import { AI_EXCLUDED_TOOL_MESSAGE } from "@/lib/ai-exclusion";

export type McpToolError = {
  /// Sent back to the model. Says what went wrong AND what to try next.
  message: string;
  /// False for "this will never work, stop trying" (no permission),
  /// true for "a different call could succeed" (stop the timer first).
  recoverable: boolean;
};

/// Errors the model can do something about get an explicit next step.
/// Anything not listed here falls through to a deliberately vague message
/// - see `toMcpToolError` for why that is the safe default.
const KNOWN: Record<string, McpToolError> = {
  ForbiddenError: {
    message:
      "Permission denied: your Ankora role does not allow this action. Do not retry this tool. Tell the user which action was refused and suggest they ask an Ankora admin.",
    recoverable: false,
  },
  // A client portal user who connected the staff endpoint. Their own
  // connector is /api/mcp/portal; nothing on this one is theirs.
  PortalUserOnStaffConnectorError: {
    message:
      "This connector is for Ankora staff. Client portal users connect to the Ankora client portal connector instead: the same address with /portal at the end (/api/mcp/portal). Do not retry; tell the user to add that connector.",
    recoverable: false,
  },
  UnauthorizedError: {
    message:
      "Your Ankora MCP token is no longer valid (revoked, expired, or the account was deactivated). Do not retry. Tell the user to issue a new token.",
    recoverable: false,
  },
  // Parallel timers (5.10.2026): up to two running, never two on one
  // client. ParallelTimerConfirmationRequiredError is answered inside
  // start_timer itself, with the running client's name; this entry is the
  // fallback if it ever surfaces from another tool.
  SameClientTimerError: {
    message:
      "A timer is already running for this client, and a client can only have one. Ask the user whether to stop it (stop_timer with that client) or leave it running. Do not start another for the same client.",
    recoverable: true,
  },
  TimerLimitError: {
    message:
      "The user already has the maximum number of timers running. Call get_active_timer to see them, then ask the user which one to stop with stop_timer (pass its client) before starting another.",
    recoverable: true,
  },
  // 28.10.2026: see lib/ai-exclusion.ts.
  AiExcludedError: {
    message: AI_EXCLUDED_TOOL_MESSAGE,
    recoverable: false,
  },
  ParallelTimerConfirmationRequiredError: {
    message:
      "Another timer is already running. Ask the user whether to run both in parallel (each client is billed the full time). Only if they agree, call start_timer again with confirmParallel: true.",
    recoverable: true,
  },
  EditWindowExpiredError: {
    message:
      "This entry is outside the 48-hour self-edit window, so the user cannot change it themselves. Do not retry. Tell the user an Ankora admin has to make this edit.",
    recoverable: false,
  },
  OverlapError: {
    message:
      "The time range overlaps an existing entry for this user. Call list_my_time_entries for that day to see what is already recorded. If the other entry is for a different client, create_time_entry can record both in parallel: ask the user, and only if they agree call it again with confirmParallel: true. Two entries on the same client cannot overlap; ask the user which times they meant.",
    recoverable: true,
  },
  BackdateReasonRequiredError: {
    message:
      "Backdated entries require a reason. Ask the user why the entry is being added late, then call the tool again with that reason.",
    recoverable: true,
  },
  NoteRequiredError: {
    message:
      "Ankora requires a short note on any time entry that is not linked to a task, because the client's activity summary is written from these notes. Ask the user in a few words what was done for the client, then call the tool again with that note (or with the task, if the work belongs to one).",
    recoverable: true,
  },
  FutureEntryError: {
    message:
      "The entry ends in the future, which Ankora does not accept. Check the date and time with the user and call again.",
    recoverable: true,
  },
  // Documents (12.10.2026): the client file's Drive folder is not set up.
  DriveNotConfiguredError: {
    message:
      "Ankora's document storage is not connected yet, so documents cannot be filed or read. Do not retry. Tell the user an Ankora admin needs to connect the client documents folder.",
    recoverable: false,
  },
  // 3.11.2026, "לא רושמים בחבילה סגורה". create_time_entry answers this
  // itself with the bank's dates; this is the fallback from any other tool.
  ClosedBankError: {
    message:
      "Nothing was recorded: this time falls in a client's closed hour bank (a newer package or cycle has been opened since). Ask the user whether to record it in the open bank instead; with create_time_entry that is intoOpenBank: true. Do not retry unchanged.",
    recoverable: true,
  },
  ClosedBankOverrideReasonRequiredError: {
    message:
      "Changing a closed hour bank needs a reason. Ask the user why, then call again with that reason.",
    recoverable: true,
  },
  RunningTimersOnClientError: {
    message:
      "Timers are running on this client, and a package cannot be loaded or a cycle opened until they stop. Tell the user; do not stop other people's timers.",
    recoverable: true,
  },
  ConflictError: {
    message:
      "This record changed since it was read. Re-read it with the matching list or get tool and retry once with fresh values.",
    recoverable: true,
  },
};

/// Maps a thrown value to the text the tool returns.
///
/// The fallback is intentionally uninformative. An unexpected throw from
/// the domain layer can carry a Prisma error with a table name, a
/// constraint, or a fragment of a row in it, and `/api/mcp` hands its
/// output straight to a model that may repeat it back to the user or into
/// a chat log. Known errors are curated above; everything else is logged
/// server-side and summarised here.
/// Thrown by the staff tools when the signed-in person is a client portal
/// user. Named so toMcpToolError can point them at the right connector
/// instead of a generic permission refusal.
export class PortalUserOnStaffConnectorError extends Error {
  constructor() {
    super("Client portal users use /api/mcp/portal");
    this.name = "PortalUserOnStaffConnectorError";
  }
}

export function toMcpToolError(err: unknown): McpToolError {
  const name = err instanceof Error ? err.name : "";
  const known = KNOWN[name];
  if (known) return known;
  // A rule of the domain said no (lib/domain-error.ts). Its message is
  // written for the person and names what to do ("record when and how
  // the client approved"), so it goes back as is, with its code. Never
  // an unexpected error: those stay vague below.
  // 2.12.2026: a subclass with its own name (UnipileMailError, "the item is
  // not in the mailbox") counts too. Matched by name only, it came back as
  // "an unexpected server error" and opened a critical system issue.
  if (err instanceof DomainError || (name === "DomainError" && err instanceof Error)) {
    const code = (err as Error & { code?: unknown }).code;
    return {
      message: `Ankora refused this action: ${err.message}${typeof code === "string" ? ` (${code})` : ""}. Tell the user why in their words, and fix the call or do the missing step first if you can.`,
      recoverable: true,
    };
  }

  // A bug, not a refusal: it becomes a system issue, with the tool's name
  // (lib/mcp/tool-context.ts, reported by withToolMeasurement).
  noteUnexpectedToolError(err);
  return {
    message:
      "Ankora could not complete this action because of an unexpected server error. Do not retry the same call. Tell the user the action failed and that the error is recorded in Ankora's logs.",
    recoverable: false,
  };
}

/// Shapes a tool failure the way the MCP SDK expects. `isError: true` is
/// what tells the client this is a failed call rather than a successful
/// one that happens to describe a problem.
export function toolFailure(err: unknown): {
  content: { type: "text"; text: string }[];
  isError: true;
} {
  const { message } = toMcpToolError(err);
  return { content: [{ type: "text", text: message }], isError: true };
}

/// Shapes a successful tool result carrying JSON. Tool output goes back as
/// text either way; pretty-printing costs a few tokens and buys far more
/// reliable reading by the model than a single dense line.
export function toolJson(value: unknown): {
  content: { type: "text"; text: string }[];
} {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

/// Shapes a successful tool result carrying prose. Used where a sentence
/// reads better than a JSON object ("No timer is running.").
export function toolText(text: string): {
  content: { type: "text"; text: string }[];
} {
  return { content: [{ type: "text", text }] };
}
