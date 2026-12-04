// What a client reads as the name of an hour row (4.12.2026).
//
// Until now an hour row was named by the task's internal title whenever the
// entry had a task, visible to the client or not. A client read the team's
// own working titles in the portal's hours tables, in the CSV, Excel and PDF
// export, and in the scheduled weekly and monthly report emails. Found while
// reviewing ops/client-screen-hadas (#456, closed unmerged), which fixed it
// on a branch that never reached main.
//
// The rule is the one every other portal screen uses (client-portal.ts,
// listVisibleTasks and toPromise): a task names the row only if the client
// already sees it, that is clientVisible, not ARCHIVED and not deleted, and
// then by clientTitle when someone wrote one, the title otherwise. An entry
// on a subtask is named by its top-level task, the one the client sees.
// Anything else returns null, and the caller shows the category, as it
// already does for an entry with no task.
//
// Pure, with no server-only import, so it can be unit tested.

export interface ActivityNameTask {
  title: string;
  clientTitle: string | null;
  clientVisible: boolean;
  status: string;
  deletedAt: Date | null;
}

export function portalActivityName(
  task: (ActivityNameTask & { parent?: ActivityNameTask | null }) | null | undefined,
  hiddenFromAi = false,
): string | null {
  if (!task || hiddenFromAi) return null;
  const shown = task.parent ?? task;
  if (!shown.clientVisible || shown.status === "ARCHIVED" || shown.deletedAt) return null;
  return shown.clientTitle?.trim() || shown.title;
}

/// The task fields portalActivityName reads, for a Prisma select.
export const ACTIVITY_NAME_SELECT = {
  title: true,
  clientTitle: true,
  clientVisible: true,
  status: true,
  deletedAt: true,
} as const;
