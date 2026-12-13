import { test, expect } from "./fixtures";

// Org brain, phase 2 (14.10.2026): "ממתין לאישור", submitted for real.
// Since 20.10.2026 it is the tab "ידע מהחילוץ" of "אישורים"; the old
// address redirects there, which these tests go through on purpose.
// The Preview seed puts six demo proposals back to pending on every build
// (see the seed's own comment); this file edits and approves one and
// rejects another, whichever are still pending, so a retry still has two.
// Same prose rule as flows-admin: modules are named in words here, never
// by path.
//
// @covers action:(product)/app/(authenticated)/knowledge/actions
// @covers screen:/app/knowledge
// @covers screen:/app/approvals
// @covers screen:/app/brain-metrics
// @covers screen:/app/extraction-quality
// @covers action:(product)/app/(authenticated)/extraction-quality/actions

test.describe.configure({ timeout: 90_000 });

const CLIENT = "demo-client-b";

// 13.12.2026, stage 5: "אישור אוטומטי" opens on the three groups; the
// measures of before are under "פירוט מלא", closed until opened.
async function openDetails(page: import("@playwright/test").Page) {
  await page.goto("/app/extraction-quality");
  await expect(page.getByRole("heading", { level: 1, name: "אישור אוטומטי" })).toBeVisible({ timeout: 30_000 });
  const details = page.getByTestId("auto-details");
  if ((await details.getAttribute("open")) === null) await page.getByTestId("auto-details-toggle").click();
  await expect(page.getByTestId("quality-overall")).toBeVisible();
}

test.describe("knowledge/actions", () => {
  test("a proposal edited and approved enters the file; a rejected one does not", async ({ page }) => {
    await page.goto(`/app/knowledge?clientId=${CLIENT}`);
    await expect(page.getByRole("heading", { level: 1, name: "אישורים" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "סוגי אישורים" }).getByRole("link", { name: /^ידע מהחילוץ/ })).toHaveAttribute("aria-current", "page");
    const pending = page.locator("li", { hasText: "[DEMO] הצעה" }).filter({ has: page.getByRole("button", { name: "אישור", exact: true }) });
    expect(await pending.count(), "the Preview seed should leave demo proposals pending").toBeGreaterThanOrEqual(2);

    const edited = `[E2E] אושר ${Date.now().toString(36)}`;
    await pending.first().getByRole("button", { name: "עריכה ואישור" }).click();
    let dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator('textarea[name="body"]').fill(edited);
    let written = page.waitForResponse((r) => r.request().method() === "POST" && r.status() < 400);
    await dialog.getByRole("button", { name: "אישור עם השינויים" }).click();
    await written;

    await page.reload();
    const target = page.locator("li", { hasText: "[DEMO] הצעה" }).filter({ has: page.getByRole("button", { name: "אישור", exact: true }) }).first();
    const headline = (await target.locator("p").nth(1).innerText()).trim();
    await target.getByRole("button", { name: "דחייה" }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator('input[name="reason"]').fill("[E2E] לא רלוונטי");
    written = page.waitForResponse((r) => r.request().method() === "POST" && r.status() < 400);
    await dialog.getByRole("button", { name: "דחייה" }).click();
    await written;

    await page.reload();
    await expect(page.locator("li", { hasText: `נדחה: ${headline}` }).first()).toBeVisible({ timeout: 15_000 });

    // The approved one is in the client's file, with its source.
    await page.goto(`/app/clients/${CLIENT}/client-file`);
    await expect(page.getByText(edited).first(), "the approved proposal did not reach the file").toBeVisible({ timeout: 15_000 });
  });

  // 3.11.2026: a missing field says why it is needed and offers a wording,
  // and the same note on several steps is one line. Read only: the seed's
  // proposals with gaps stay pending for the next run.
  test("a missing field says why, offers a wording, and one line stands for several steps", async ({ page }) => {
    await page.goto(`/app/knowledge?clientId=${CLIENT}`);
    await expect(page.getByRole("heading", { level: 1, name: "אישורים" })).toBeVisible();
    // Never approved here, so the seed's two stay pending on every run.
    const rule = page.locator("li", { hasText: "[DEMO] כלל בלי כלל ביניים" }).first();
    await expect(rule, "the Preview seed should leave the proposals with gaps pending").toBeVisible({ timeout: 15_000 });
    await expect(rule.getByText(/^למה: כלל מוצע לא חל/)).toBeVisible();
    await expect(rule.getByTestId("proposal-suggested")).toContainText("כמו היום, עד שהכלל מאושר.");
    await expect(rule.getByRole("button", { name: "להשלים בנוסח המוצע ולאשר" })).toBeVisible();
    await expect(rule.getByRole("button", { name: "אישור", exact: true }), "blocked: only the wording or the edit").toHaveCount(0);

    const process = page.locator("li", { hasText: "[DEMO] תהליך עם שלבים אוטומטיים" }).first();
    await expect(process.getByTestId("proposal-flag").filter({ hasText: "אוטומטיים" })).toHaveCount(1);
    await expect(process.getByText(/שלבים 1, 2 ו-3 אוטומטיים/)).toBeVisible();
    await expect(process.getByTestId("proposal-suggested")).toContainText("שלב 1: אדם בודק שמייל בתיבת היוצאים קיים.");
  });

  // 20.10.2026: the bulk reject drawer opened clipped inside the sticky
  // selection bar (a backdrop filter there trapped its fixed position),
  // so the reason field was out of reach. Opened and dismissed, nothing
  // written, so the seed's pending proposals are left for the test above.
  test("rejecting several at once opens a full drawer with the reason field", async ({ page }) => {
    await page.goto(`/app/knowledge?clientId=${CLIENT}`);
    const batch = page.locator("section", { hasText: "[DEMO] הצעות לדוגמה" }).first();
    const all = batch.getByRole("checkbox", { name: /^הכול/ });
    test.skip((await all.count()) === 0, "fewer than two demo proposals still pending");
    await all.check();
    await batch.getByRole("button", { name: /^דחיית \d+$/ }).click();
    const dialog = page.getByRole("dialog", { name: "דחיית הצעות" });
    const reason = dialog.locator('input[name="reason"]');
    await expect(reason).toBeVisible();
    await expect(reason).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "דחייה", exact: true })).toBeInViewport();
    const box = await dialog.locator("div.absolute.inset-y-0").boundingBox();
    expect(box?.height ?? 0, "the drawer should be as tall as the viewport, not the selection bar").toBeGreaterThan(300);
    await dialog.getByRole("button", { name: "סגירה" }).last().click();
    await expect(dialog).toHaveCount(0);
  });

  // Filters (claude/knowledge-review-filters-spec-2026-10-17.md). The demo
  // proposals are all notes, so a kind chip narrows to them, a narrowing
  // filter hides decided rows, and a select change lands in the URL.
  test("filters live in the URL and narrow to what matches", async ({ page }) => {
    await page.goto(`/app/knowledge?clientId=${CLIENT}&kind=FACT.NOTE`);
    const filters = page.getByRole("form", { name: "סינון הצעות" });
    await expect(filters.getByRole("link", { name: /^הערה/ })).toHaveAttribute("aria-current", "true");
    await expect(page.locator("li", { hasText: "[DEMO] הצעה" }).first()).toBeVisible();
    await expect(page.locator("li", { hasText: /^(אושר|נדחה): / }), "decided rows show only when nothing narrows the items").toHaveCount(0);

    await filters.getByText("עוד סינונים").click();
    await filters.getByRole("combobox", { name: "ממתין" }).selectOption("7");
    await expect(page).toHaveURL(/age=7/, { timeout: 30_000 });
    await expect(page).toHaveURL(/kind=FACT\.NOTE/);

    await filters.getByRole("link", { name: "ניקוי הסינון" }).click();
    await expect(page).toHaveURL(/\/app\/approvals\?tab=knowledge$/, { timeout: 30_000 });
  });

  test("the client's file tab shows what waits for it, with the same actions", async ({ page }) => {
    await page.goto(`/app/clients/${CLIENT}?tab=file`);
    const section = page.getByTestId("client-pending-proposals");
    await expect(section).toBeVisible({ timeout: 30_000 });
    await expect(section.getByRole("heading", { name: "ממתין לאישור" })).toBeVisible();
    const row = section.locator("li", { hasText: "[DEMO] הצעה" }).first();
    await expect(row.getByRole("button", { name: "אישור", exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: "למשימה" })).toBeVisible();
  });

  test("turning a proposal into a task asks what to do and fills in by when", async ({ page }) => {
    await page.goto(`/app/clients/${CLIENT}?tab=file`);
    const section = page.getByTestId("client-pending-proposals");
    await expect(section).toBeVisible({ timeout: 30_000 });
    const row = section.locator("li", { hasText: "[DEMO] הצעה" }).first();
    await row.getByRole("button", { name: "למשימה" }).click();
    const form = page.getByTestId("proposal-task-form");
    await expect(form).toBeVisible();
    await expect(form.getByText("מה עושים? כותרת המשימה")).toBeVisible();
    await expect(form.locator('input[name="dueDate"]')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await expect(form.getByText("הקטגוריה נבחרת לפי הכותרת")).toBeVisible();
  });

  test("a manager reads the measures of every client's file", async ({ page }) => {
    await page.goto("/app/brain-metrics");
    await expect(page.getByRole("heading", { level: 1, name: "מדדי התיק" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("metrics-all").getByText("תיעוד תהליכים")).toBeVisible();
    await expect(page.getByTestId("metrics-clients")).toBeVisible();
  });

  test("a manager reads the extraction quality, and changes its window", async ({ page }) => {
    await openDetails(page);
    await expect(page.getByTestId("quality-overall")).toBeVisible();
    await expect(page.getByTestId("quality-queue")).toBeVisible();
    await expect(page.getByTestId("quality-weeks").locator("tbody tr")).toHaveCount(8);
    await expect(page.getByTestId("quality-tasks")).toBeVisible();
    const form = page.getByTestId("quality-window");
    await form.locator('input[name="since"]').fill("2026-01-01");
    await form.getByRole("button", { name: "הצגה" }).click();
    await expect(page).toHaveURL(/since=2026-01-01/);
    await expect(page.getByTestId("quality-window")).toContainText("1.1.2026");
  });

  // 12.12.2026 (Ariel): the cells table by kind, collapsed, with filters
  // and sorting that stay in the address.
  test("a manager reads the cells by kind, opens one, and the filters stay in the link", async ({ page }) => {
    await openDetails(page);
    const table = page.getByTestId("quality-cells");
    test.skip((await table.count()) === 0, "no proposals in the window on this database");
    await expect(page.getByTestId("cells-legend")).toContainText("משבצת = סוג ההצעה × חדש או עדכון × רמת בדיקה");
    await expect(page.getByTestId("cells-show-small")).not.toBeChecked();

    // Collapsed by default: kinds only; a click opens the cells of one.
    const toggle = table.getByTestId("cell-group-toggle").first();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(table.locator("tr[data-cell]")).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(table.locator("tr[data-cell], tr[data-hidden-cells]").first()).toBeVisible();

    // Filters and sorting are written to the address, and a link keeps them.
    await table.locator('button[data-sort="decided"]').click();
    await expect(page).toHaveURL(/sort=decided/);
    await page.getByTestId("cells-filter-action").selectOption("CHANGE");
    await expect(page).toHaveURL(/action=CHANGE/);
    await page.reload();
    await expect(page.getByTestId("cells-filter-action")).toHaveValue("CHANGE");
    if ((await page.getByTestId("quality-cells").count()) > 0) {
      await expect(page.getByTestId("quality-cells").locator('th:has(button[data-sort="decided"])')).toHaveAttribute("aria-sort", "descending");
    } else {
      await expect(page.getByText("אין משבצות שמתאימות לסינון.")).toBeVisible();
    }
  });

  // 12.12.2026 (Ariel): the header row stays in view while the rows
  // scroll, and each header explains itself on a tap.
  test("the cells table keeps its header in view and explains its columns", async ({ page }) => {
    await openDetails(page);
    const table = page.getByTestId("quality-cells");
    test.skip((await table.count()) === 0, "no proposals in the window on this database");
    await page.getByTestId("cells-show-small").check();
    const toggles = table.getByTestId("cell-group-toggle");
    for (let i = 0; i < (await toggles.count()); i++) await toggles.nth(i).click();

    const box = page.getByTestId("quality-cells-scroll");
    await box.scrollIntoViewIfNeeded();
    await box.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const head = await page.getByTestId("quality-cells-head").boundingBox();
    const frame = await box.boundingBox();
    expect(head && frame, "the table and its header are on the page").toBeTruthy();
    expect(Math.abs(head!.y - frame!.y), "the header row sits at the top of the table's box after scrolling").toBeLessThan(3);
    await expect(page.getByTestId("quality-cells-head")).toBeInViewport();

    const hint = table.locator('th[data-col="lowerBound"]').getByTestId("cell-header-hint");
    await hint.click();
    await expect(page.getByRole("tooltip")).toContainText("הרף לאוטומטי");
  });

  // 12.12.2026: a pending count opens "אישורים" on exactly those proposals.
  test("a cell's pending count opens the queue with exactly that many proposals, filtered", async ({ page }) => {
    await openDetails(page);
    const table = page.getByTestId("quality-cells");
    test.skip((await table.count()) === 0, "no proposals in the window on this database");
    await page.getByTestId("cells-show-small").check();
    const toggles = table.getByTestId("cell-group-toggle");
    for (let i = 0; i < (await toggles.count()); i++) await toggles.nth(i).click();
    const link = table.locator("tr[data-cell]").getByTestId("cell-pending-link").first();
    test.skip((await link.count()) === 0, "nothing pending in any cell on this database");
    const count = Number(await link.getAttribute("data-count"));
    expect(count).toBeGreaterThan(0);
    const href = (await link.getAttribute("href")) ?? "";
    expect(href).toMatch(/^\/app\/approvals\?tab=knowledge&kind=[^&]+&action=(CREATE|CHANGE)&level=(HIGH|MEDIUM|LOW)&scope=all$/);

    await link.click();
    await expect(page).toHaveURL(/\/app\/approvals\?tab=knowledge/, { timeout: 30_000 });
    const filters = page.getByRole("form", { name: "סינון הצעות" });
    await expect(filters.getByTestId("review-filter-action")).toBeVisible();
    await expect(filters.getByTestId("review-filter-level")).toBeVisible();
    await expect(page.getByTestId("review-pending-proposal"), "the queue shows as many as the cell said").toHaveCount(count);

    // "ניקוי הסינון" takes them off and keeps "של כולם".
    await filters.getByTestId("review-filters-clear").click();
    await expect(page).toHaveURL(/\/app\/approvals\?tab=knowledge&scope=all$/, { timeout: 30_000 });
    await expect(page.getByTestId("review-filter-action")).toHaveCount(0);
  });

  // 13.12.2026, stage 5: the three groups, a manager's hold on a cell
  // behind a dialog with its numbers, and lifting a pause from here.
  test("a manager reads the three groups and this week's line", async ({ page }) => {
    await page.goto("/app/extraction-quality");
    await expect(page.getByRole("heading", { level: 1, name: "אישור אוטומטי" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("auto-status")).toBeVisible();
    await expect(page.getByTestId("auto-trend").locator("li")).toHaveCount(8);
    for (const g of ["auto", "onTheWay", "manual"]) await expect(page.getByTestId(`auto-group-${g}`)).toBeVisible();
    await expect(page.getByTestId("auto-safety")).toBeVisible();
    await expect(page.getByTestId("auto-details")).not.toHaveAttribute("open", "");
  });

  test("a manager holds a cell manual behind a dialog, and lets it go back to the rule", async ({ page }) => {
    await page.goto("/app/extraction-quality");
    await expect(page.getByRole("heading", { level: 1, name: "אישור אוטומטי" })).toBeVisible({ timeout: 30_000 });
    // The first cell on the page that is not held manual already.
    const cell = page.locator('[data-testid="auto-cell"]:not([data-group="manual"])').first();
    test.skip((await cell.count()) === 0, "no cell with proposals on this database");
    const key = await cell.getAttribute("data-cell");
    const from = await cell.getAttribute("data-group");
    const row = () => page.locator(`[data-testid="auto-cell"][data-cell="${key}"]`);
    // A group shows its first cells; the rest are under "עוד".
    const reveal = async () => {
      if (await row().isVisible()) return;
      const more = page.locator("details", { has: row() });
      await more.locator("summary").first().click();
      await expect(row()).toBeVisible();
    };

    // The dialog states the numbers, and "לא עכשיו" changes nothing.
    await row().getByTestId("cell-override-menu").click();
    await row().locator('[data-testid="cell-override-choice"][data-override="FORCE_MANUAL"]').click();
    let dialog = page.getByTestId("cell-override-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("להשאיר ידני תמיד?");
    await expect(dialog).toContainText("נכונות");
    await dialog.getByRole("button", { name: "לא עכשיו" }).click();
    await expect(dialog).toBeHidden();
    await expect(row()).toHaveAttribute("data-group", from!);

    await row().getByTestId("cell-override-menu").click();
    await row().locator('[data-testid="cell-override-choice"][data-override="FORCE_MANUAL"]').click();
    dialog = page.getByTestId("cell-override-dialog");
    let written = page.waitForResponse((r) => r.request().method() === "POST" && r.status() < 400);
    await dialog.getByTestId("cell-override-confirm").click();
    await written;
    await page.reload();
    await expect(row()).toHaveAttribute("data-group", "manual", { timeout: 30_000 });
    await reveal();

    // Back to the rule, so a retry finds it where it was.
    await row().getByTestId("cell-override-menu").click();
    await row().locator('[data-testid="cell-override-choice"][data-override="CLEAR"]').click();
    dialog = page.getByTestId("cell-override-dialog");
    written = page.waitForResponse((r) => r.request().method() === "POST" && r.status() < 400);
    await dialog.getByTestId("cell-override-confirm").click();
    await written;
    await page.reload();
    await expect(row().getByTestId("cell-override-menu")).toBeAttached({ timeout: 30_000 });
    await reveal();
    await row().getByTestId("cell-override-menu").click();
    await expect(row().locator('[data-testid="cell-override-choice"][data-override="CLEAR"]')).toHaveCount(0);
  });

  test("a client's pause is lifted from this screen", async ({ page }) => {
    await page.goto("/app/extraction-quality");
    await expect(page.getByRole("heading", { level: 1, name: "אישור אוטומטי" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("auto-pauses")).toBeVisible();
    const pause = page.locator('[data-testid="auto-pause"][data-scope="CLIENT"]').first();
    test.skip((await pause.count()) === 0, "no client is paused on this database");
    const id = await pause.getAttribute("id");
    const written = page.waitForResponse((r) => r.request().method() === "POST" && r.status() < 400);
    await pause.getByTestId("auto-pause-lift").click();
    await written;
    await page.reload();
    await expect(page.locator(`[id="${id}"]`)).toHaveCount(0, { timeout: 30_000 });
  });
});
