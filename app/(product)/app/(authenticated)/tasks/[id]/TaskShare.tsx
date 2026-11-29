"use client";
import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, Mail, MessageCircle, Send } from "lucide-react";
import { whatsappHref } from "@/lib/whatsapp";
import { MAX_SHARE_NOTE, shareBody, shareSubject, type ShareChannels, type ShareTaskFacts } from "@/lib/task-share-message";
import { shareTaskAction } from "./actions";

// The labels moved to lib/task-share-message.ts (29.11.2026), where the
// server writes the same message. Re-exported for the screen's imports.
export { MESSAGE_PRIORITY_LABELS, MESSAGE_STATUS_LABELS } from "@/lib/task-share-message";
export type { ShareChannels } from "@/lib/task-share-message";

export type SharePerson = { id: string; name: string; email: string; whatsappNumber: string | null };

const FIELD =
  "w-full rounded-[9px] border border-app-border-strong bg-white px-2.5 py-2.5 text-[13px] text-app-text-primary outline-none focus:border-gold";

const PRIMARY = "flex items-center gap-1.5 rounded-full bg-app-accent px-4 py-2.5 text-sm font-medium text-app-text-primary disabled:opacity-60";
const SECONDARY =
  "flex items-center gap-1.5 rounded-full border border-app-surface-nav bg-white px-4 py-2.5 text-sm font-medium text-app-text-primary disabled:opacity-60";

// 28.10.2026: "שיתוף" on a task. A task handed to Hadas is one she should
// hear about from the person who handed it, in their words.
//
// The recipient starts as the task's assignee unless that is the person
// sharing. "בלי נמען" opens WhatsApp's own contact picker, or a mail with
// an empty "to".
//
// 31.10.2026: the mail button opens a Gmail draft in a new tab, with
// authuser set to the sharer's own address, since everyone on the team
// works in Gmail in the browser.
//
// 29.11.2026 (Ariel): the message is sent from here when it can be. Since
// the panel was built each person can connect their own WhatsApp number
// and their own mailbox, and both can send. So:
//   - "שליחה בוואטסאפ" sends from the sharer's connected number to the
//     colleague's number, the one on their profile or else the number
//     they connected (Hadas's button was off because only the second
//     existed);
//   - "שליחה במייל" sends from the sharer's connected mailbox, as a mail
//     from them, right to left, so the Gmail alignment hint is not needed;
//   - a sharer with neither connected gets the drafts, as before, and a
//     line saying what to connect;
//   - "העתקת ההודעה" stays as the fallback.
// The checks (who may receive it, whose number, the block list) are in
// lib/app-domain/task-share.ts, never here.
export function TaskShare({
  taskId,
  task,
  url,
  people,
  defaultRecipientId,
  senderEmail = null,
  channels = { whatsapp: false, mailbox: null },
  onDone,
}: {
  taskId: string;
  task: ShareTaskFacts;
  url: string;
  people: SharePerson[];
  defaultRecipientId: string | null;
  /// The sharer's work address, so a draft opens in that Google account.
  senderEmail?: string | null;
  /// What the sharer can send from directly.
  channels?: ShareChannels;
  onDone: () => void;
}) {
  const t = useTranslations("tasks.detail.share");
  const [recipientId, setRecipientId] = useState(defaultRecipientId ?? "");
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<"gmail" | "copied" | "copy-failed" | null>(null);
  const [sent, setSent] = useState<{ channel: "whatsapp" | "email"; to: string; from: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const recipient = people.find((p) => p.id === recipientId) ?? null;

  const subject = shareSubject(task);
  const body = useMemo(() => shareBody(task, url, recipient?.name ?? null, note), [recipient, note, task, url]);

  // encodeURIComponent, not URLSearchParams: the latter writes spaces as
  // "+", and a "+" in the note must stay a "+".
  const gmailQuery: [string, string][] = [
    ...(senderEmail ? [["authuser", senderEmail] as [string, string]] : []),
    ["view", "cm"],
    ["fs", "1"],
    ["to", recipient?.email ?? ""],
    ["su", subject],
    ["body", body],
  ];
  const gmailHref = `https://mail.google.com/mail/?${gmailQuery
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&")}`;
  // wa.me with no number opens WhatsApp's contact picker with the text.
  const waHref = recipient
    ? whatsappHref(recipient.whatsappNumber, body)
    : `https://wa.me/?text=${encodeURIComponent(body)}`;

  const canSendMail = Boolean(recipient && channels.mailbox);
  const canSendWhatsapp = Boolean(recipient?.whatsappNumber && channels.whatsapp);

  function resetOutcome() {
    setSent(null);
    setError(null);
    setFeedback(null);
  }

  function send(channel: "whatsapp" | "email") {
    if (!recipient || pending) return;
    resetOutcome();
    startTransition(async () => {
      const result = await shareTaskAction({ taskId, recipientId: recipient.id, channel, note });
      if (result.ok) setSent({ channel: result.channel, to: result.to, from: result.from });
      else setError(result.error || t("feedback.sendFailed"));
    });
  }

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${body}`);
      setFeedback("copied");
    } catch {
      setFeedback("copy-failed");
    }
  }

  return (
    <div data-testid="task-share" className="mt-4 rounded-xl border border-app-border bg-app-surface-sunken p-4">
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="block min-w-0" style={{ flex: "0 1 220px" }}>
          <span className="mb-1.5 block text-[11px] text-app-text-secondary">{t("recipient")}</span>
          <select
            aria-label={t("recipient")}
            value={recipientId}
            onChange={(e) => {
              setRecipientId(e.target.value);
              resetOutcome();
            }}
            className={FIELD}
          >
            <option value="">{t("noRecipient")}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0" style={{ flex: "1 1 260px" }}>
          <span className="mb-1.5 block text-[11px] text-app-text-secondary">{t("note")}</span>
          <input
            dir="auto"
            value={note}
            maxLength={MAX_SHARE_NOTE}
            onChange={(e) => {
              setNote(e.target.value);
              setSent(null);
            }}
            placeholder={t("notePlaceholder")}
            className={FIELD}
          />
        </label>
        <div className="flex shrink-0 flex-wrap items-center gap-2" style={{ marginInlineStart: "auto" }}>
          <button
            type="button"
            onClick={onDone}
            className="rounded-full px-3 py-2.5 text-sm text-app-text-secondary hover:text-app-text-primary"
          >
            {t("close")}
          </button>
          {canSendMail ? (
            <button type="button" onClick={() => send("email")} disabled={pending} data-testid="task-share-send-mail" className={SECONDARY}>
              <Mail size={15} />
              {pending ? t("sending") : t("sendEmail")}
            </button>
          ) : (
            <a
              href={gmailHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                resetOutcome();
                setFeedback("gmail");
              }}
              data-testid="task-share-mail"
              className={SECONDARY}
            >
              <Mail size={15} />
              {t("gmail")}
            </a>
          )}
          {canSendWhatsapp ? (
            <button type="button" onClick={() => send("whatsapp")} disabled={pending} data-testid="task-share-send-whatsapp" className={PRIMARY}>
              <Send size={15} />
              {pending ? t("sending") : t("sendWhatsapp")}
            </button>
          ) : waHref ? (
            <a href={waHref} target="_blank" rel="noopener noreferrer" data-testid="task-share-whatsapp" className={PRIMARY}>
              <MessageCircle size={15} />
              {t("whatsapp")}
            </a>
          ) : (
            <span
              aria-disabled="true"
              className="flex cursor-not-allowed items-center gap-1.5 rounded-full bg-app-neutral-soft px-4 py-2.5 text-sm font-medium text-app-text-tertiary"
            >
              <MessageCircle size={15} />
              {t("whatsapp")}
            </span>
          )}
        </div>
      </div>
      {recipient && !recipient.whatsappNumber && (
        <p data-testid="task-share-no-whatsapp" className="mt-3 text-[12.5px] text-app-text-secondary">
          {t("noWhatsapp", { name: recipient.name })}
        </p>
      )}
      {recipient && (!channels.mailbox || (recipient.whatsappNumber && !channels.whatsapp)) && (
        <div data-testid="task-share-connect" className="mt-2 space-y-0.5 text-[12px] text-app-text-tertiary">
          {!channels.mailbox && <p>{t("connectMailbox")}</p>}
          {recipient.whatsappNumber && !channels.whatsapp && <p>{t("connectWhatsapp")}</p>}
        </div>
      )}
      {sent && (
        <p role="status" data-testid="task-share-sent" className="mt-3 flex items-center gap-1.5 text-[12.5px] font-medium text-app-text-primary">
          <Check size={14} />
          {sent.channel === "whatsapp"
            ? t("feedback.sentWhatsapp", { name: sent.to })
            : t("feedback.sentEmail", { name: sent.to, from: sent.from ?? "" })}
        </p>
      )}
      {error && (
        <p role="alert" data-testid="task-share-error" className="mt-3 text-[12.5px] text-app-error">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-app-text-tertiary">
        <button
          type="button"
          onClick={copyMessage}
          data-testid="task-share-copy"
          className="flex items-center gap-1 underline underline-offset-2 hover:text-app-text-primary"
        >
          {feedback === "copied" ? <Check size={12} /> : <Copy size={12} />}
          {t("copy")}
        </button>
      </div>
      {feedback && (
        <p role="status" data-testid="task-share-feedback" className="mt-2 text-[12.5px] text-app-text-primary">
          {t(FEEDBACK_KEY[feedback])}
        </p>
      )}
      {feedback === "gmail" && (
        // 1.11.2026: Gmail fills the body from the link as plain text and
        // takes no direction from it, so Hebrew lands left-aligned. Only the
        // draft needs this: a mail sent from here is written right to left.
        <div data-testid="task-share-rtl-hint" className="mt-2 text-[12px] leading-relaxed text-app-text-secondary">
          <p>{t("rtlHint")}</p>
          <p className="mt-1">{t("rtlSetting")}</p>
        </div>
      )}
    </div>
  );
}

const FEEDBACK_KEY = {
  gmail: "feedback.gmail",
  copied: "feedback.copied",
  "copy-failed": "feedback.copyFailed",
} as const;
