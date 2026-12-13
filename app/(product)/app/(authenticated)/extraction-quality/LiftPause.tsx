"use client";
import { useState } from "react";
import { useToast } from "@/components/app/toast/ToastProvider";
import { liftPauseAction } from "./actions";

// "אישור אוטומטי" (13.12.2026, stage 5): "להחזיר לכניסה אוטומטית" on a
// client's pause, moved here from the approvals screen. Words from the page.

export type LiftWords = { lift: string; lifting: string; lifted: string; failed: string };

export function LiftPause({ id, words }: { id: string; words: LiftWords }) {
  const [pending, setPending] = useState(false);
  const { showToast } = useToast();
  async function lift() {
    setPending(true);
    const r = await liftPauseAction(id);
    setPending(false);
    if (r.error) showToast({ tone: "error", title: words.failed, description: r.error });
    else showToast({ tone: "info", title: words.lifted });
  }
  return (
    <button
      type="button"
      disabled={pending}
      onClick={lift}
      className="tap-area whitespace-nowrap rounded-lg border border-app-border px-3 py-1 text-xs font-medium text-app-text-primary hover:border-app-accent disabled:opacity-50"
      data-testid="auto-pause-lift"
    >
      {pending ? words.lifting : words.lift}
    </button>
  );
}
