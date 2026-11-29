import type { TaskPriority, TaskStatus } from "@prisma/client";

// "שיתוף" on a task (28.10.2026), the message itself.
//
// Pure, so the screen (preview, copy, the draft fallbacks) and the server
// (direct send from the screen and from the connector, 29.11.2026) write
// the same words. ADR 0006: the message is content for a colleague,
// written in Hebrew whatever the sharer's interface language.

export const MESSAGE_STATUS_LABELS: Record<TaskStatus, string> = {
  OPEN: "פתוחה",
  IN_PROGRESS: "בביצוע",
  PENDING_APPROVAL: "ממתינה לאישור",
  DONE: "הושלמה",
  ARCHIVED: "בארכיון",
};

export const MESSAGE_PRIORITY_LABELS: Record<TaskPriority, string> = {
  LOW: "נמוכה",
  NORMAL: "רגילה",
  HIGH: "גבוהה",
  URGENT: "דחופה",
};

/// What a sharer can send from directly (29.11.2026).
export type ShareChannels = {
  /// The sharer has a connected WhatsApp number to send from.
  whatsapp: boolean;
  /// The sharer's own connected mailbox, or null.
  mailbox: string | null;
};

/// The longest note a share may carry. The screen's field and the
/// connector both stop here.
export const MAX_SHARE_NOTE = 1000;

export type ShareTaskFacts = {
  title: string;
  clientName: string;
  statusLabel: string;
  /// ISO, or null.
  dueDate: string | null;
  /// Only for a high or urgent task: "רגילה" says nothing.
  priorityLabel: string | null;
};

export function shareFacts(task: { title: string; clientName: string; status: TaskStatus; priority: TaskPriority; dueDate: string | null }): ShareTaskFacts {
  return {
    title: task.title,
    clientName: task.clientName,
    statusLabel: MESSAGE_STATUS_LABELS[task.status],
    dueDate: task.dueDate,
    priorityLabel: task.priority === "HIGH" || task.priority === "URGENT" ? MESSAGE_PRIORITY_LABELS[task.priority] : null,
  };
}

export function shareSubject(task: ShareTaskFacts): string {
  return `משימה: ${task.title} (${task.clientName})`;
}

export function shareBody(task: ShareTaskFacts, url: string, recipientName: string | null, note: string): string {
  const lines: string[] = [];
  if (recipientName) lines.push(`היי ${recipientName.split(" ")[0]},`, "");
  if (note.trim()) lines.push(note.trim(), "");
  lines.push(`משימה: ${task.title}`, `לקוח: ${task.clientName}`, `סטטוס: ${task.statusLabel}`);
  if (task.priorityLabel) lines.push(`עדיפות: ${task.priorityLabel}`);
  if (task.dueDate) lines.push(`תאריך יעד: ${formatDay(task.dueDate)}`);
  lines.push("", `לפתיחת המשימה: ${url}`);
  return lines.join("\n");
}

// Hebrew on purpose: part of the message, not of the interface.
function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("he-IL", { dateStyle: "medium", timeZone: "Asia/Jerusalem" }).format(new Date(iso));
}
