"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { MoreHorizontal, LogOut, Home } from "lucide-react";
import { useTranslations } from "next-intl";
import { NAV_ICONS } from "./nav-icons";
import { useShellNav } from "./portal-preview-nav";
import type { NavItem } from "./nav-groups";

// Spec 11.1: "Bottom navigation עם 3-5 יעדים בלבד." AppShell.tsx computes
// the full, role-filtered `items` list (2 items for a bare employee, up to
// 9 for SUPER_ADMIN) - this component is what turns that into a real
// bottom tab bar rather than the old header hamburger. To honor "3-5"
// literally no matter how long a given role's nav is, it always shows at
// most the first 4 items as direct tabs plus a 5th "עוד" (more) tab; "עוד"
// opens a sheet with whatever didn't fit plus the account/sign-out block
// the old hamburger used to show. See ADR addendum section 14.5.
export function BottomNav({
  items: staffItems,
  portalItems,
  userName,
  roleLabel,
}: {
  items: NavItem[];
  /// Set only during a staff preview of the portal (portal-preview-nav.ts).
  portalItems?: NavItem[];
  userName: string;
  roleLabel: string;
}) {
  const pathname = usePathname();
  const t = useTranslations("shell");
  const { items } = useShellNav(staffItems, portalItems);
  const [moreOpen, setMoreOpen] = useState(false);

  const direct = items.slice(0, 4);
  const overflow = items.slice(4);

  function isActive(href: string) {
    if (href === "/app" || href === "/app/portal") return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-app-border bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      aria-label={t("mainNav")}
    >
      <div className="grid grid-cols-5">
        {direct.map((item) => {
          const Icon = NAV_ICONS[item.href] ?? Home;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              // Same reason as Sidebar.tsx: nothing behind these links is
              // prefetchable, and a phone is the last place to spend a
              // dozen requests on pages nobody has asked for yet.
              prefetch={false}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] ${
                active ? "text-app-text-primary" : "text-app-text-tertiary"
              }`}
            >
              <Icon size={20} strokeWidth={active ? 2.25 : 1.75} />
              <span className="max-w-full truncate">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-label={t("bottomNav.moreOptions")}
          aria-expanded={moreOpen}
          className="flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] text-app-text-tertiary"
        >
          <MoreHorizontal size={20} strokeWidth={1.75} />
          <span>{t("bottomNav.more")}</span>
        </button>
      </div>

      {moreOpen && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true">
          <button
            type="button"
            aria-label={t("close")}
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-app-surface-nav/30"
          />
          {/* Capped at the screen and scrollable: a Super Admin's list is
              taller than an iPhone SE or 15, and without the cap the sheet's
              top (name, role, the first links) sat above the screen with
              nothing to scroll (iPhone audit, 17.11.2026). */}
          <div className="absolute inset-x-0 bottom-0 max-h-[calc(100dvh-env(safe-area-inset-top)-0.5rem)] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-app-border bg-white px-6 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pt-6 shadow-lg">
            <div className="mb-4 border-b border-app-border pb-4">
              <p dir="auto" className="text-sm font-medium text-app-text-primary">{userName}</p>
              <p className="text-xs text-app-text-tertiary">{roleLabel}</p>
            </div>
            {overflow.length > 0 && (
              <nav className="mb-4 flex flex-col">
                {overflow.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    onClick={() => setMoreOpen(false)}
                    // 44px rows (Apple's minimum) in place of 20px text
                    // lines with 16px gaps (iPhone audit, 17.11.2026).
                    className="flex min-h-[44px] items-center gap-3 text-sm text-app-text-primary"
                  >
                    {(() => {
                      const Icon = NAV_ICONS[item.href] ?? Home;
                      return <Icon size={18} strokeWidth={1.75} />;
                    })()}
                    {item.label}
                  </Link>
                ))}
              </nav>
            )}
            <button
              onClick={() => signOut({ callbackUrl: "/app/login" })}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-full border border-app-border px-4 text-sm font-medium text-app-text-secondary"
            >
              <LogOut size={16} strokeWidth={1.75} />
              {t("logout")}
            </button>
          </div>
        </div>
      )}
    </nav>
  );
}
