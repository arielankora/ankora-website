"use client";
import { TopBarBack } from "./BackSlot";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { NavItem } from "./nav-groups";
import { ShellTimerPill } from "./ActiveTimerProvider";
import { useShellNav } from "./portal-preview-nav";
import { NotificationsBell, type NotificationSummary } from "./NotificationsBell";
import { NEW_TASK_KEY, OPEN_DRAWER_EVENT, OPEN_DRAWER_PARAM, PENDING_OPEN_KEY, type OpenDrawerDetail } from "./drawer-keys";

// App redesign (handoff README, App Shell section): "סרגל עליון:
// position:sticky, backdrop-filter:blur(8px), רקע rgba(255,255,255,.92),
// ריפוד 11px 28px, min-height:62px, flex-wrap:wrap." Desktop-only (md+) -
// the existing mobile-only wordmark header in AppShell.tsx is untouched,
// this renders alongside it and is hidden below md.
//
// DOM order is [actions cluster, breadcrumb+title]: spec puts the
// timer/bell/CTA cluster on the physical right and the breadcrumb/title on
// the physical left. In this app's RTL layout the inline-start edge is the
// right, so the first flex child (not row-reversed) lands there - the
// second child lands at the left/end edge. See inline comments below.
export function TopBar({
  items: staffItems,
  portalItems,
  notifications,
  unreadCount,
  showPrimaryCta: staffCta,
}: {
  items: NavItem[];
  /// Set only during a staff preview of the portal (portal-preview-nav.ts).
  portalItems?: NavItem[];
  notifications: NotificationSummary[];
  unreadCount: number;
  showPrimaryCta: boolean;
}) {
  const pathname = usePathname();
  const t = useTranslations("shell");
  // In a portal preview the manager sees the client's top bar: no "דיווח
  // חדש", no "משימה חדשה" (3.11.2026, Hadas's review).
  const { items, inPortalPreview } = useShellNav(staffItems, portalItems);
  const showPrimaryCta = staffCta && !inPortalPreview;
  const current = [...items].reverse().find((item) => (item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href)));

  return (
    <header className="sticky top-0 z-30 hidden min-h-[62px] flex-wrap items-center justify-between gap-4 border-b border-app-border bg-white/92 px-7 py-[11px] backdrop-blur-[8px] md:flex">
      {/* Right (start) side: live timer pill, notification bell, primary CTA. */}
      <div className="flex items-center gap-3">
        {/* Live: kept in step with the other tabs and the server (ActiveTimerProvider). */}
        <ShellTimerPill />
        <NotificationsBell notifications={notifications} unreadCount={unreadCount} />
        {showPrimaryCta && (
          <Link
            href="/app/timer?tab=mine"
            className="flex items-center gap-1.5 rounded-full bg-app-accent px-4 py-2 text-[13px] font-medium text-app-text-primary"
          >
            <Plus size={15} strokeWidth={2.25} />
            {t("topBar.newEntry")}
          </Link>
        )}
        {/* Ariel, 26.9.2026: a task is opened as often as time is
            logged, and it deserves the same place. Secondary styling so
            the two do not compete: time logging stays the primary action.
            On the tasks screen it opens the drawer in place; anywhere else
            it goes there and the drawer opens on arrival. */}
        {showPrimaryCta && (
          <Link
            href={`/app/tasks?${OPEN_DRAWER_PARAM}=${NEW_TASK_KEY}`}
            onClick={(e) => {
              if (pathname === "/app/tasks") {
                e.preventDefault();
                const detail: OpenDrawerDetail = { key: NEW_TASK_KEY, handled: false };
                window.dispatchEvent(new CustomEvent(OPEN_DRAWER_EVENT, { detail }));
                // The page's drawer has not hydrated yet: leave a note it
                // reads when it mounts. See PENDING_OPEN_KEY.
                if (!detail.handled) (window as unknown as Record<string, unknown>)[PENDING_OPEN_KEY] = NEW_TASK_KEY;
              }
            }}
            className="flex items-center gap-1.5 rounded-full border border-gold/60 bg-white px-4 py-2 text-[13px] font-medium text-app-text-primary hover:border-gold"
          >
            <Plus size={15} strokeWidth={2.25} />
            {t("topBar.newTask")}
          </Link>
        )}
      </div>

      {/* Left (end) side: breadcrumb + screen title. */}
      <div className="flex min-w-0 items-center gap-3">
        {/* 19.10.2026: a detail screen's way back, registered by PageBack. */}
        <TopBarBack />
        <div className="min-w-0 text-end">
          {current?.groupLabel && <p className="truncate text-[11px] text-app-text-tertiary">{current.groupLabel}</p>}
          <p className="truncate text-[16.5px] font-medium text-app-text-primary">{current?.label ?? "Ankora"}</p>
        </div>
      </div>
    </header>
  );
}
