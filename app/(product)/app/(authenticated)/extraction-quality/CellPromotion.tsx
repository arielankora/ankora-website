"use client";
import { useState } from "react";
import { useToast } from "@/components/app/toast/ToastProvider";
import { demoteAutoCellAction, promoteAutoCellAction } from "./actions";

// Stage 3 of extraction quality (12.12.2026): "להעביר לאוטומטי" and
// "להחזיר לאישור ידני" on a cell, each behind a dialog that states the
// numbers. The words come worded from the page (the server), so this
// component needs no part of the dictionary in the browser.

export type CellPromotionWords = {
  button: string;
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  saving: string;
  done: string;
  failed: string;
};

export function CellPromotion(props: { mode: "promote" | "demote"; cellKey: string; window: { days: number | null; since: string | null }; words: CellPromotionWords }) {
  const { mode, cellKey, window, words } = props;
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const { showToast } = useToast();

  async function run() {
    setPending(true);
    const r = mode === "promote" ? await promoteAutoCellAction(cellKey, window) : await demoteAutoCellAction(cellKey);
    setPending(false);
    if (r.error) {
      showToast({ tone: "error", title: words.failed, description: r.error });
      return;
    }
    setOpen(false);
    showToast({ tone: "info", title: words.done });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          mode === "promote"
            ? "tap-area whitespace-nowrap rounded-lg bg-app-accent px-2.5 py-1 text-xs font-medium text-white"
            : "tap-area whitespace-nowrap rounded-lg border border-app-border px-2.5 py-1 text-xs font-medium text-app-text-primary hover:border-app-accent"
        }
        data-testid={mode === "promote" ? "cell-promote" : "cell-demote"}
      >
        {words.button}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => !pending && setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={words.title}
            className="w-full max-w-md space-y-3 rounded-2xl border border-app-border bg-white p-5 text-start shadow-lg"
            onClick={(e) => e.stopPropagation()}
            data-testid="cell-promotion-dialog"
          >
            <p className="text-sm font-medium text-app-text-primary">{words.title}</p>
            <p className="text-sm text-app-text-secondary" dir="auto">
              {words.body}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={run}
                className="tap-area min-h-9 rounded-lg bg-app-accent px-3 text-sm font-medium text-white disabled:opacity-50"
                data-testid="cell-promotion-confirm"
              >
                {pending ? words.saving : words.confirm}
              </button>
              <button type="button" disabled={pending} onClick={() => setOpen(false)} className="tap-area min-h-9 rounded-lg px-3 text-sm text-app-text-secondary disabled:opacity-50">
                {words.cancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
