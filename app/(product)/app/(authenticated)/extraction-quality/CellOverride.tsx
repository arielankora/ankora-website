"use client";
import { useState } from "react";
import { useToast } from "@/components/app/toast/ToastProvider";
import type { CellOverride as Override } from "@/lib/auto-cells";
import { setCellOverrideAction } from "./actions";

// "אישור אוטומטי" (13.12.2026, stage 5): a manager's hold on one cell, from
// a small menu: "להשאיר ידני תמיד", "אוטומטי גם מתחת לרף", or back to the
// rule. Each behind a dialog that states the cell's numbers. The words
// come worded from the page (the server), so this needs no part of the
// dictionary in the browser.

export type OverrideChoice = { value: Override | null; label: string; title: string; body: string; confirm: string; done: string };

export type CellOverrideWords = { menu: string; cancel: string; saving: string; failed: string };

export function CellOverride(props: { cellKey: string; choices: OverrideChoice[]; words: CellOverrideWords }) {
  const { cellKey, choices, words } = props;
  const [menu, setMenu] = useState(false);
  const [chosen, setChosen] = useState<OverrideChoice | null>(null);
  const [pending, setPending] = useState(false);
  const { showToast } = useToast();
  if (choices.length === 0) return null;

  async function run(c: OverrideChoice) {
    setPending(true);
    const r = await setCellOverrideAction(cellKey, c.value);
    setPending(false);
    if (r.error) {
      showToast({ tone: "error", title: words.failed, description: r.error });
      return;
    }
    setChosen(null);
    showToast({ tone: "info", title: c.done });
  }

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
        className="tap-area whitespace-nowrap rounded-lg border border-app-border px-2 py-0.5 text-xs text-app-text-secondary hover:border-app-accent"
        data-testid="cell-override-menu"
      >
        {words.menu}
      </button>
      {menu && (
        <span role="menu" className="absolute end-0 top-full z-20 mt-1 flex w-56 flex-col rounded-lg border border-app-border bg-white p-1 text-start shadow-md">
          {choices.map((c) => (
            <button
              key={c.value ?? "clear"}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                setChosen(c);
              }}
              className="tap-area rounded-md px-2 py-1.5 text-start text-xs text-app-text-primary hover:bg-app-neutral-soft"
              data-testid="cell-override-choice"
              data-override={c.value ?? "CLEAR"}
            >
              {c.label}
            </button>
          ))}
        </span>
      )}
      {chosen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => !pending && setChosen(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={chosen.title}
            className="w-full max-w-md space-y-3 rounded-2xl border border-app-border bg-white p-5 text-start shadow-lg"
            onClick={(e) => e.stopPropagation()}
            data-testid="cell-override-dialog"
          >
            <p className="text-sm font-medium text-app-text-primary">{chosen.title}</p>
            <p className="text-sm text-app-text-secondary" dir="auto">
              {chosen.body}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => run(chosen)}
                className="tap-area min-h-9 rounded-lg bg-app-accent px-3 text-sm font-medium text-white disabled:opacity-50"
                data-testid="cell-override-confirm"
              >
                {pending ? words.saving : chosen.confirm}
              </button>
              <button type="button" disabled={pending} onClick={() => setChosen(null)} className="tap-area min-h-9 rounded-lg px-3 text-sm text-app-text-secondary disabled:opacity-50">
                {words.cancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
