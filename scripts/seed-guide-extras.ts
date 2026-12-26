// Demo data for the guide screens that the two guide seeds left empty
// (29.11.2026): the communications screen and its WhatsApp setup, the
// client's connections, the agents, the system issues, the scanned
// mailboxes, and (26.12.2026) the decided proposals behind "אישור אוטומטי"
// (/app/extraction-quality). Shared by scripts/seed-guide-he.ts and scripts/seed-guide-en.ts,
// like seed-guide-claude-usage.ts. Only the words differ between languages.
//
// Nothing here talks to Unipile, Google or any outside service: the rows
// are written as if the connections had been made, and the screens read
// them from the database. The communications screen shows the stored
// conversations when UNIPILE_API_KEY is unset, which is how the pictures
// are taken. Run after a guide seed, on the same local database:
//
//   npx tsx scripts/seed-guide-extras.ts --lang=he   (or --lang=en)
//
// or let the guide seed call it at its end.

import type { Prisma, PrismaClient } from "@prisma/client";

type Lang = "he" | "en";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const W = {
  he: {
    rotem: "רותם גרינברג (דמו)",
    miriam: "מרים סלע (דמו)",
    group: "אורביט: צוות הנהלה (דמו)",
    unknown: "+972 50-000-0009",
    msgs: [
      ["in", "בוקר טוב, אפשר לקבוע את הביקור של הטכנאי ליום שלישי?"],
      ["out", "בוקר טוב רותם, בודקת מול הספק וחוזרת אלייך עד הצהריים."],
      ["in", "מעולה, תודה. ואם אפשר, שיביא גם את המטען הנוסף."],
      ["out", "סגור: שלישי ב-10:00, כולל המטען. שלחתי לך זימון."],
    ],
    miriamMsgs: [
      ["in", "הגיע אלינו מכתב מרשות המסים, צילמתי ושלחתי."],
      ["out", "קיבלתי, תודה. אני מעבירה לרואה החשבון ומעדכנת."],
    ],
    groupMsgs: [["in", "מי מגיע לישיבה ביום חמישי?"], ["out", "אני מאשרת הגעה, ואביא את הסיכום הרבעוני."]],
    unknownMsgs: [["in", "שלום, קיבלתי את המספר שלכם מחברה. אפשר לדבר על שירותי משרד?"]],
    transcript: "שלום, מדברת מאורביט. רציתי לוודא שהחשבונית של החודש יצאה, ושאלה נוספת לגבי חידוש הביטוח למשרד.",
    connConsent: "רותם גרינברג (דמו), מנכ\"ל, אישרה בשיחה ב-",
    issues: [
      { area: "email", key: "send:report", title: "שליחת דוח מתוזמן נכשלה", detail: "שירות המייל החזיר 429: יותר מדי בקשות. ננסה שוב בריצה הבאה.", severity: "CRITICAL", count: 3 },
      { area: "comms", key: "transcribe:voice", title: "תמלול של הודעה קולית נכשל", detail: "הקובץ ארוך מהמותר לחלק אחד, ונחתך לחלקים.", severity: "WARNING", count: 1 },
      { area: "cron", key: "job:mail-waits", title: "בדיקת התשובות למיילים נקטעה באמצע", detail: "הריצה לא הסתיימה אחרי 20 דקות.", severity: "CRITICAL", count: 1 },
    ],
    resolved: { area: "mcp", key: "tool:create_task", title: "יצירת משימה דרך Claude נכשלה", note: "תוקן: שדה הקטגוריה הפך לאופציונלי." },
    note: "Claude: נראה שזה קשור לשינוי במגבלות של שירות המייל. פתחתי תיקון.",
    cats: ["דוחות", "לקוחות", "פנימי"],
    agents: [
      { slug: "weekly-client-report", name: "דוח שבועי ללקוח", purpose: "כותב בכל יום ראשון סיכום של מה שנעשה בשבוע לכל לקוח, כטיוטה לאישור.", kind: "SCHEDULED", cat: 0 },
      { slug: "inbox-triage", name: "מיון תיבת הלקוח", purpose: "עובר על המיילים החדשים בתיבת הלקוח, מסמן מה דחוף ופותח משימה למה שדורש טיפול.", kind: "CLIENT_PROJECT", cat: 1 },
      { slug: "supplier-check", name: "בדיקת ספק חדש", purpose: "בודק ספק חדש מול רשימת הדרישות של הלקוח ומכין סיכום להחלטה.", kind: "SKILL", cat: 1 },
      { slug: "monthly-hours", name: "סיכום שעות חודשי", purpose: "מסכם את השעות של החודש לכל לקוח ומשווה לבנק השעות.", kind: "SCHEDULED", cat: 2 },
    ],
    blocks: [
      ["role", "תפקיד", "את/ה עוזר/ת תפעול של אנקורה, וכותב/ת ללקוח {{שם_הלקוח}}."],
      ["steps", "שלבים", "1. קרא/י את המשימות שנסגרו השבוע.\n2. כתוב/כתבי סיכום קצר לפי נושאים.\n3. שמור/שמרי כטיוטה."],
      ["rules", "לעולם לא", "לא שולחים ללקוח בלי אישור של אדם."],
    ],
    paramLabel: "שם הלקוח",
    runOk: "נכתבה טיוטה ל-4 לקוחות.",
    runFail: "לא הצלחתי לקרוא את תיבת הלקוח: החיבור פג.",
    lesson: "כדאי לציין בסיכום גם משימות שנפתחו השבוע ולא רק שנסגרו.",
    mailSubjectClient: "אורביט טכנולוגיות (דמו)",
  },
  en: {
    rotem: "Rotem Green (demo)",
    miriam: "Miriam Sela (demo)",
    group: "Orbit: management team (demo)",
    unknown: "+972 50-000-0009",
    msgs: [
      ["in", "Good morning, can we book the technician's visit for Tuesday?"],
      ["out", "Good morning Rotem, checking with the vendor and getting back to you by noon."],
      ["in", "Great, thanks. And if possible, the extra charger too."],
      ["out", "Done: Tuesday at 10:00, charger included. I sent you an invite."],
    ],
    miriamMsgs: [
      ["in", "We got a letter from the tax authority, I took a photo and sent it."],
      ["out", "Got it, thanks. Passing it to the accountant and I'll update you."],
    ],
    groupMsgs: [["in", "Who is coming to Thursday's meeting?"], ["out", "I'll be there, and I'll bring the quarterly summary."]],
    unknownMsgs: [["in", "Hello, a friend gave me your number. Can we talk about office services?"]],
    transcript: "Hello, this is Orbit. I wanted to make sure this month's invoice went out, and one more question about renewing the office insurance.",
    connConsent: "Rotem Green (demo), CEO, approved on a call on ",
    issues: [
      { area: "email", key: "send:report", title: "Sending a scheduled report failed", detail: "The email service answered 429: too many requests. It will be tried again on the next run.", severity: "CRITICAL", count: 3 },
      { area: "comms", key: "transcribe:voice", title: "Transcribing a voice message failed", detail: "The file was longer than one part allows, and was cut into parts.", severity: "WARNING", count: 1 },
      { area: "cron", key: "job:mail-waits", title: "The email reply check was cut off", detail: "The run did not finish after 20 minutes.", severity: "CRITICAL", count: 1 },
    ],
    resolved: { area: "mcp", key: "tool:create_task", title: "Creating a task through Claude failed", note: "Fixed: the category field is optional now." },
    note: "Claude: this looks related to a change in the email service's limits. I opened a fix.",
    cats: ["Reports", "Clients", "Internal"],
    agents: [
      { slug: "weekly-client-report", name: "Weekly client report", purpose: "Every Sunday writes a summary of the week's work for each client, as a draft for approval.", kind: "SCHEDULED", cat: 0 },
      { slug: "inbox-triage", name: "Client inbox triage", purpose: "Goes over new emails in the client's mailbox, marks what is urgent and opens a task for what needs handling.", kind: "CLIENT_PROJECT", cat: 1 },
      { slug: "supplier-check", name: "New supplier check", purpose: "Checks a new supplier against the client's requirements and prepares a summary for a decision.", kind: "SKILL", cat: 1 },
      { slug: "monthly-hours", name: "Monthly hours summary", purpose: "Sums up the month's hours for each client and compares them with the hour bank.", kind: "SCHEDULED", cat: 2 },
    ],
    blocks: [
      ["role", "Role", "You are an Ankora operations assistant, writing for the client {{client_name}}."],
      ["steps", "Steps", "1. Read the tasks closed this week.\n2. Write a short summary by topic.\n3. Save it as a draft."],
      ["rules", "Never", "Nothing is sent to the client without a person's approval."],
    ],
    paramLabel: "Client name",
    runOk: "Wrote a draft for 4 clients.",
    runFail: "Could not read the client's mailbox: the connection expired.",
    lesson: "The summary should also mention tasks opened this week, not only those closed.",
    mailSubjectClient: "Orbit Technologies (demo)",
  },
} as const;

/// Decided proposals for "אישור אוטומטי", as copies of the guide seed's
/// pending ones: which of them (by what they are), at which review level,
/// new or an update, entered on their own or decided by a person, how many,
/// and how many of those were wrong. Chosen so that each of the screen's
/// three groups has cells, and one cell goes up by the rule.
const DECIDED: { kind: string; level: "HIGH" | "MEDIUM" | "LOW"; action?: "SUPERSEDE"; auto?: boolean; count: number; bad: number }[] = [
  { kind: "FACT.PREFERENCE", level: "HIGH", auto: true, count: 30, bad: 0 },
  { kind: "FACT.PREFERENCE", level: "MEDIUM", count: 26, bad: 0 },
  { kind: "FACT.SCOPE_IN", level: "HIGH", auto: true, count: 18, bad: 1 },
  { kind: "FACT.SCOPE_IN", level: "MEDIUM", count: 16, bad: 1 },
  { kind: "CONTACT", level: "HIGH", auto: true, count: 34, bad: 1 },
  { kind: "CONTACT", level: "HIGH", action: "SUPERSEDE", auto: true, count: 9, bad: 0 },
  { kind: "CONTACT", level: "MEDIUM", count: 14, bad: 0 },
  { kind: "SYSTEM", level: "HIGH", auto: true, count: 12, bad: 0 },
  { kind: "SYSTEM", level: "MEDIUM", count: 9, bad: 0 },
  { kind: "POLICY", level: "HIGH", count: 15, bad: 4 },
  { kind: "FACT.QUESTION", level: "MEDIUM", count: 20, bad: 9 },
  { kind: "FACT.TEMPORARY", level: "HIGH", auto: true, count: 11, bad: 0 },
  { kind: "FACT.TEMPORARY", level: "LOW", count: 12, bad: 6 },
  { kind: "FACT.REQUIREMENT", level: "HIGH", action: "SUPERSEDE", auto: true, count: 8, bad: 0 },
  { kind: "FACT.REQUIREMENT", level: "MEDIUM", count: 17, bad: 2 },
];

/// Writes DECIDED over the last eight weeks, then runs the nightly rule once,
/// so "עלו וירדו" has a move in it. Nothing enters a client file. The rows go
/// into closed batches of their own: in the seed's open ones they would all
/// show on "ידע מהחילוץ" too.
async function seedDecidedProposals(prisma: PrismaClient, superId: string, adminId: string, now: Date): Promise<void> {
  const { proposalKindKey } = await import("@/lib/knowledge-review-filters");
  const pending = await prisma.knowledgeProposal.findMany({ where: { state: "PENDING" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const rows: Prisma.KnowledgeProposalCreateManyInput[] = [];
  const closedBatch = new Map<string, string>();
  for (const id of new Set(pending.map((p) => p.batchId))) {
    const open = await prisma.knowledgeBatch.findUniqueOrThrow({ where: { id } });
    const closed = await prisma.knowledgeBatch.create({
      data: { clientId: open.clientId, sourceId: open.sourceId, via: open.via, createdById: open.createdById, createdAt: new Date(now.getTime() - 60 * DAY), closedAt: new Date(now.getTime() - DAY) },
    });
    closedBatch.set(id, closed.id);
  }
  DECIDED.forEach((d, n) => {
    const from = pending.find((p) => proposalKindKey({ target: p.target, payload: p.payload as Record<string, unknown> }) === d.kind);
    if (!from) throw new Error(`seed-guide-extras: the guide seed has no pending ${d.kind} proposal to copy`);
    for (let i = 0; i < d.count; i++) {
      // The wrong ones are the oldest: this week has none.
      const wrong = i >= d.count - d.bad;
      const createdAt = new Date(now.getTime() - 2 * DAY - ((i + 1) * 54 * DAY) / d.count - n * HOUR);
      const looked = new Date(createdAt.getTime() + 20 * HOUR);
      rows.push({
        batchId: closedBatch.get(from.batchId)!,
        clientId: from.clientId,
        target: from.target,
        action: d.action ?? "CREATE",
        payload: from.payload as Prisma.InputJsonValue,
        reason: from.reason,
        confidence: from.confidence,
        reviewLevel: d.level,
        tierAtCreation: d.auto ? "AUTO" : "INDIVIDUAL",
        bulk: false,
        createdAt,
        ...(d.auto
          ? { state: "APPROVED" as const, autoApplied: true, decidedAt: createdAt, ...(wrong ? { revertedAt: looked, revertedById: adminId } : { autoReviewedAt: looked, autoReviewedById: adminId }) }
          : { state: wrong ? ("REJECTED" as const) : ("APPROVED" as const), rejectReason: wrong ? "[DEMO]" : null, decidedAt: new Date(createdAt.getTime() + 9 * HOUR), decidedById: i % 3 ? superId : adminId }),
      });
    }
  });
  await prisma.knowledgeProposal.createMany({ data: rows });
  const { recomputeAutoCells } = await import("@/lib/app-domain/auto-center");
  await recomputeAutoCells(now);
}

export async function seedGuideExtras(prisma: PrismaClient, lang: Lang, now = new Date()): Promise<void> {
  const w = W[lang];
  const at = (msAgo: number) => new Date(now.getTime() - msAgo);
  const byEmail = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const superId = await byEmail("demo.superadmin@ankora.co.il");
  const adminId = await byEmail("demo.admin@ankora.co.il");
  const empId = await byEmail("demo.employee1@ankora.co.il");
  const emp2Id = await byEmail("demo.employee2@ankora.co.il");
  const CLIENT = "demo-client-a";

  // --- Communications: the super admin's number, stored, with four chats and a call.
  await prisma.user.update({ where: { id: superId }, data: { commsAccessLevel: "FULL" } });
  const channel = await prisma.commsChannel.create({
    data: { accountId: "demo-wa-account", phone: "+972500000005", ownerUserId: superId, storeEnabled: true, storeStartedAt: at(40 * DAY), historyLoadedAt: at(39 * DAY), excludedViewerIds: [emp2Id] },
  });
  const chat = async (ext: string, name: string, otherPhone: string | null, isGroup: boolean, msgs: readonly (readonly string[])[], startAgo: number, groupClientId?: string) => {
    const last = at(startAgo - (msgs.length - 1) * 7 * MIN);
    const conv = await prisma.commsConversation.create({
      data: { channelId: channel.id, externalChatId: ext, name, otherPhone, isGroup, lastMessageAt: last, groupClientId: groupClientId ?? null, backfilledAt: at(39 * DAY), reviewedAt: at(39 * DAY) },
    });
    let i = 0;
    for (const [dir, text] of msgs) {
      await prisma.commsMessage.create({
        data: { conversationId: conv.id, externalId: `${ext}-${i}`, at: at(startAgo - i * 7 * MIN), isSender: dir === "out", senderName: dir === "out" ? null : name, text },
      });
      i++;
    }
  };
  await chat("demo-chat-rotem", w.rotem, "+972520000001", false, w.msgs, 50 * MIN);
  await chat("demo-chat-miriam", w.miriam, "+972540000003", false, w.miriamMsgs, 3 * HOUR);
  await chat("demo-chat-group", w.group, null, true, w.groupMsgs, 26 * HOUR, CLIENT);
  await chat("demo-chat-unknown", w.unknown, "+972500000009", false, w.unknownMsgs, 2 * DAY);
  const rec = await prisma.callRecording.create({
    data: { emailId: "demo-call-1", mailAccountId: "demo-mail", fromPhone: "+972520000001", toPhone: "+97237000000", otherPhone: "+972520000001", direction: "IN", callAt: at(5 * HOUR), durationSec: 184, sizeBytes: 1_480_000 },
  });
  await prisma.transcript.create({ data: { recordingId: rec.id, status: "DONE", text: w.transcript, model: "demo", attempts: 1, doneAt: at(5 * HOUR - 4 * MIN) } });

  // --- The client's connections: Google, a mailbox through Unipile, and who uses it.
  await prisma.clientConnection.create({
    data: { clientId: CLIENT, kind: "GOOGLE_OAUTH", account: "office@orbit.example", scopes: ["gmail.readonly", "drive.file"], ownerUserId: superId, consentText: w.connConsent + "12.11.2026", connectedById: superId, connectedAt: at(17 * DAY), lastUsedAt: at(6 * HOUR) },
  });
  const mailbox = await prisma.clientConnection.create({
    data: { clientId: CLIENT, kind: "UNIPILE_MAIL", account: "rotem@orbit.example", scopes: [], unipileAccountId: "demo-unipile-mail", connectedById: adminId, connectedAt: at(3 * DAY), lastUsedAt: at(2 * HOUR) },
  });
  await prisma.mailboxAccess.create({ data: { connectionId: mailbox.id, userId: empId, canSend: true, grantedById: adminId, grantedAt: at(3 * DAY) } });
  await prisma.mailboxAccess.create({ data: { connectionId: mailbox.id, userId: emp2Id, canSend: false, grantedById: adminId, grantedAt: at(2 * DAY) } });

  // --- System issues and the nightly runs.
  let n = 0;
  for (const it of w.issues) {
    n++;
    await prisma.systemIssue.create({
      data: { area: it.area, key: it.key, title: it.title, detail: it.detail, severity: it.severity, count: it.count, firstSeenAt: at((n * 9 + 20) * HOUR), lastSeenAt: at(n * 3 * HOUR), lastAlertedAt: it.severity === "CRITICAL" ? at(n * 3 * HOUR) : null, note: n === 1 ? w.note : null, prUrl: n === 1 ? "https://github.com/arielankora/ankora-website/pull/700" : null },
    });
  }
  await prisma.systemIssue.create({
    data: { area: w.resolved.area, key: w.resolved.key, title: w.resolved.title, severity: "WARNING", status: "RESOLVED", count: 2, firstSeenAt: at(5 * DAY), lastSeenAt: at(4 * DAY), resolvedAt: at(3 * DAY), resolvedById: superId, note: w.resolved.note },
  });
  const jobs: [string, "ok" | "failed" | "cut"][] = [
    ["scheduled-reports", "failed"], ["comms-recordings", "ok"], ["vault-rewrap", "ok"], ["claude-usage-retention", "ok"],
    ["system-health", "ok"], ["alerts-reconcile", "ok"], ["mail-waits", "cut"],
  ];
  for (const [job, state] of jobs) {
    const start = at(8 * HOUR + jobs.findIndex((j) => j[0] === job) * 3 * MIN);
    await prisma.cronRun.create({
      data:
        state === "cut"
          ? { job, startedAt: start }
          : { job, startedAt: start, finishedAt: new Date(start.getTime() + 40_000), ok: state === "ok", summary: state === "ok" ? { done: 1 } : { failedSteps: ["send"] }, error: state === "ok" ? null : "{\"send\":\"429\"}" },
    });
  }

  // --- Agents: categories, four agents, versions, installations, runs.
  const cats = [];
  for (let i = 0; i < w.cats.length; i++) cats.push(await prisma.agentCategory.create({ data: { name: w.cats[i], sortOrder: i } }));
  const blocks = w.blocks.map(([kind, title, body], i) => ({ key: `b${i + 1}`, kind, title, body, safety: kind === "rules" }));
  const paramKey = lang === "he" ? "שם_הלקוח" : "client_name";
  const params = [{ key: paramKey, label: w.paramLabel, level: "CLIENT", type: "TEXT", required: true, clientField: "name" }];
  let a = 0;
  for (const def of w.agents) {
    a++;
    const agent = await prisma.agent.create({
      data: { slug: def.slug, name: def.name, purpose: def.purpose, kind: def.kind, ownerId: a % 2 ? superId : empId, createdById: superId, categoryIds: [cats[def.cat].id], createdAt: at((30 - a) * DAY) },
    });
    const v1 = await prisma.agentVersion.create({
      data: { agentId: agent.id, version: 1, state: "APPROVED", actionLevel: a === 2 ? "DRAFT" : "READ", blocks, params, requirements: { connectors: a === 2 ? ["ankora"] : [], skills: [], repos: [], localMcp: [], externalRunners: [] }, files: [], changeNote: lang === "he" ? "גרסה ראשונה" : "First version", createdById: superId, createdAt: at((29 - a) * DAY), submittedAt: at((29 - a) * DAY), decidedById: adminId, decidedAt: at((28 - a) * DAY) },
    });
    if (a === 1) {
      await prisma.agentVersion.create({
        data: { agentId: agent.id, version: 2, state: "PENDING", actionLevel: "READ", blocks, params, requirements: { connectors: [], skills: [], repos: [], localMcp: [], externalRunners: [] }, files: [], changeNote: lang === "he" ? "הוספת סעיף על משימות שנפתחו השבוע" : "Adds a part about tasks opened this week", createdById: empId, createdAt: at(1 * DAY), submittedAt: at(20 * HOUR) },
      });
      await prisma.agentLesson.create({ data: { agentId: agent.id, text: w.lesson, createdById: empId, createdAt: at(2 * DAY) } });
    }
    if (a <= 2) {
      for (const [uid, idx] of [[superId, 0], [empId, 1]] as const) {
        const inst = await prisma.agentInstallation.create({
          data: { agentId: agent.id, userId: uid, surface: def.kind === "SCHEDULED" ? "SCHEDULED" : "PROJECT", clientScope: idx ? "ONE" : "ALL_MINE", clientIds: idx ? [CLIENT] : [], schedules: def.kind === "SCHEDULED" ? [{ cron: "0 8 * * 0", tz: "Asia/Jerusalem" }] : [], values: {}, pinnedVersionId: v1.id, lastCheckedAt: at(10 * HOUR), lastFetchedAt: at(10 * HOUR), createdAt: at((25 - a) * DAY) },
        });
        const failed = a === 2 && idx === 1;
        await prisma.agentRun.create({
          data: { installationId: inst.id, version: 1, outcome: failed ? "FAILED" : "OK", summary: failed ? w.runFail : w.runOk, problems: failed ? [w.runFail] : [], missing: [], startedAt: at((idx + 1) * 9 * HOUR), createdAt: at((idx + 1) * 9 * HOUR - 2 * MIN) },
        });
      }
    }
  }

  // --- Scanned mailboxes: the super admin's own, scanning, with threads and a pending "do not read".
  const mc = await prisma.mailChannel.create({
    data: { accountId: "demo-mail-scan", address: "demo.superadmin@ankora.co.il", ownerUserId: superId, kindChosenAt: at(6 * DAY), scanEnabled: true, scanStartedAt: at(6 * DAY), lastEmailAt: at(40 * MIN) },
  });
  const mc2 = await prisma.mailChannel.create({
    data: { accountId: "demo-mail-scan-2", address: "demo.employee1@ankora.co.il", ownerUserId: empId, kindChosenAt: at(4 * DAY), scanEnabled: true, scanStartedAt: at(4 * DAY), lastEmailAt: at(3 * HOUR) },
  });
  for (let i = 0; i < 6; i++) {
    await prisma.mailThread.create({
      data: { channelId: i < 4 ? mc.id : mc2.id, externalThreadId: `demo-thread-${i}`, clientIds: [i % 2 ? "demo-client-b" : CLIENT], participants: ["rotem@orbit.example"], senders: ["rotem@orbit.example"], lastEmailId: `demo-email-${i}`, lastEmailAt: at((i + 1) * 5 * HOUR), lastFromAddress: "rotem@orbit.example", emailCount: 2 + i, firstSeenAt: at((i + 2) * DAY) },
    });
  }
  await prisma.mailBlock.create({ data: { channelId: mc.id, kind: "DOMAIN", value: "bank.example", label: lang === "he" ? "הבנק הפרטי" : "Private bank", status: "APPROVED", requestedById: superId, requestedAt: at(6 * DAY), decidedById: superId, decidedAt: at(6 * DAY) } });
  await prisma.mailBlock.create({ data: { channelId: mc2.id, kind: "ADDRESS", value: "dana.family@example.com", label: lang === "he" ? "אחות של מאיה" : "Maya's sister", status: "PENDING", requestedById: empId, requestedAt: at(1 * DAY) } });

  await seedDecidedProposals(prisma, superId, adminId, now);
}

// Run on its own: npx tsx scripts/seed-guide-extras.ts --lang=he
if (process.argv[1]?.endsWith("seed-guide-extras.ts")) {
  const lang: Lang = process.argv.includes("--lang=en") ? "en" : "he";
  // lib/prisma starts with `import "server-only"`, as in the guide seeds.
  const NodeModule = require("node:module") as { _load: (req: string, ...rest: unknown[]) => unknown };
  const originalLoad = NodeModule._load;
  NodeModule._load = function (this: unknown, req: string, ...rest: unknown[]) {
    if (req === "server-only") return {};
    return originalLoad.call(this, req, ...rest);
  };
  (async () => {
    const { prisma } = (await import("@/lib/prisma")) as { prisma: PrismaClient };
    await seedGuideExtras(prisma, lang);
    console.log(`Done: guide extras (${lang}).`);
    await prisma.$disconnect();
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
