import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { checkPostBundle, formatFindings, EXCERPT_MAX } from "@/lib/blog-check.mjs";
import { validPost } from "@/tests/helpers/blog-fakes";

// The style guide's rules (lib/blog-check.mjs, 28.11.2026). One module for
// the CLI (tools/blog-agent/check-post.mjs) and the Ankora MCP's
// blog_check_post, so both say the same thing about the same bundle. The
// first block holds the CLI to that: same text, same exit code.

const CLI = path.resolve(__dirname, "../../tools/blog-agent/check-post.mjs");

function runCli(bundle: unknown): { out: string; code: number | null } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blog-check-"));
  fs.writeFileSync(path.join(dir, "post.json"), JSON.stringify(bundle));
  const r = spawnSync(process.execPath, [CLI, dir], { encoding: "utf8" });
  fs.rmSync(dir, { recursive: true, force: true });
  return { out: r.stdout.trimEnd(), code: r.status };
}

const errorsOf = (bundle: unknown, opts?: { requireHebrew?: boolean }) =>
  checkPostBundle(bundle as never, opts).filter((f) => f.level === "error").map((f) => `${f.where}: ${f.msg}`);

const pair = () => ({ he: validPost("he", "cold-email-micro-campaigns"), en: validPost("en", "cold-email-micro-campaigns-en") });

describe("the CLI and the shared module agree", () => {
  const bundles: Record<string, unknown> = {
    "a clean pair": pair(),
    "a pair with errors": { ...pair(), he: { ...pair().he, excerpt: "AI " + "א".repeat(160), title: "כותרת!" } },
    "no Hebrew post": { en: pair().en },
    "a LinkedIn text": { ...pair(), linkedin: { he: "AI זה טוב \u2014 מאוד", en: "Short" } },
  };
  for (const [name, bundle] of Object.entries(bundles)) {
    it(`prints the same report for ${name}`, () => {
      const findings = checkPostBundle(bundle as never);
      const { out, code } = runCli(bundle);
      expect(out).toBe(formatFindings(findings));
      expect(code).toBe(findings.some((f) => f.level === "error") ? 1 : 0);
    });
  }
});

describe("error rules", () => {
  it("passes a clean pair with no errors", () => {
    expect(errorsOf(pair())).toEqual([]);
  });

  it("requires the Hebrew post in a bundle, and not for one language alone", () => {
    expect(errorsOf({ en: pair().en })).toContain("he: the Hebrew post is required");
    expect(errorsOf({ en: pair().en }, { requireHebrew: false })).toEqual([]);
  });

  it("refuses a Hebrew line that opens with a Latin word", () => {
    const he = { ...pair().he, content: `${pair().he.content}\nAI עוזר לנו לכתוב מהר יותר.\n` };
    expect(errorsOf({ ...pair(), he }).some((e) => e.startsWith("he.rtl: starts with a Latin word") && e.includes("AI עוזר"))).toBe(true);
  });

  it("does not hold an English post to the Hebrew direction rule", () => {
    expect(errorsOf(pair()).filter((e) => e.startsWith("en.rtl"))).toEqual([]);
  });

  it("refuses an em dash and an en dash anywhere a reader sees", () => {
    for (const dash of ["\u2014", "\u2013"]) {
      const en = { ...pair().en, excerpt: `Small campaigns ${dash} many replies.` };
      expect(errorsOf({ ...pair(), en })).toContain("en.*: em dash or en dash used as a separator; use a comma, a colon or a new sentence");
    }
  });

  it(`refuses an excerpt over ${EXCERPT_MAX} characters, and accepts exactly ${EXCERPT_MAX}`, () => {
    const over = { ...pair().en, excerpt: "a".repeat(EXCERPT_MAX + 1) };
    expect(errorsOf({ ...pair(), en: over })).toContain(`en.excerpt: ${EXCERPT_MAX + 1} characters, the limit is ${EXCERPT_MAX}`);
    const exact = { ...pair().en, excerpt: "a".repeat(EXCERPT_MAX) };
    expect(errorsOf({ ...pair(), en: exact })).toEqual([]);
  });

  it("refuses HTML or JSX in the body, and an H1", () => {
    const en = { ...pair().en, content: `# Title\n\n<div>hi</div>\n${pair().en.content}` };
    const errors = errorsOf({ ...pair(), en });
    expect(errors).toContain("en.content: plain Markdown only, no HTML or JSX");
    expect(errors).toContain("en.content: no H1 in the body, the title is the H1");
  });

  it("refuses a slug that is not lowercase Latin words with hyphens", () => {
    expect(errorsOf({ ...pair(), en: { ...pair().en, slug: "Cold_Email" } })).toContain("en.slug: must be lowercase Latin words joined by hyphens");
    expect(errorsOf({ ...pair(), he: { ...pair().he, slug: "אימייל-קר" } })).toContain("he.slug: must be lowercase Latin words joined by hyphens");
  });

  it("refuses a category outside the six", () => {
    expect(errorsOf({ ...pair(), en: { ...pair().en, category: "news" } })[0]).toMatch(/^en\.category: must be one of personal-operations, /);
  });

  it("needs at least three complete FAQ items", () => {
    const en = { ...pair().en, faq: [{ q: "Only one?", a: "Yes." }, { q: "No answer?" }] };
    const errors = errorsOf({ ...pair(), en });
    expect(errors).toContain("en.faq: 2 items, at least 3");
    expect(errors).toContain("en.faq[1]: needs both q and a");
  });

  it("refuses exclamation marks in the title and excerpt, emoji, hype and positioning words", () => {
    const en = { ...pair().en, title: "Wow!", excerpt: "A revolutionary concierge 🚀" };
    const errors = errorsOf({ ...pair(), en });
    expect(errors).toEqual(
      expect.arrayContaining([
        "en.title: no exclamation marks",
        "en.*: no emoji",
        "en.*: hype word: revolutionary",
        "en.*: positioning word Ankora does not use: concierge",
      ])
    );
  });

  it("lets a comparison post name the positioning words, and still not hype", () => {
    const en = { ...pair().en, excerpt: "Why a concierge is not what we do." };
    expect(errorsOf({ ...pair(), en, allowComparisonTerms: true })).toEqual([]);
  });

  it("does not read a link target as words", () => {
    const en = { ...pair().en, content: `${pair().en.content}\nRead [this](/blog/personal-assistant-for-executives).\n` };
    expect(errorsOf({ ...pair(), en })).toEqual([]);
  });

  it("checks the LinkedIn text: dashes, a Latin first line in Hebrew, more than one emoji", () => {
    const errors = errorsOf({ ...pair(), linkedin: { he: "AI בשבילנו\nשורה \u2013 שנייה 🚀🚀" } });
    expect(errors).toEqual(
      expect.arrayContaining(["linkedin.he: em dash or en dash", "linkedin.he: at most one emoji", 'linkedin.he: line starts with a Latin word: "AI בשבילנו..."'])
    );
  });
});

describe("warnings", () => {
  it("warns, and does not refuse, on Latin acronyms in Hebrew", () => {
    const he = { ...pair().he, content: `${pair().he.content}\nהעבודה מול VA חסכה זמן.\n` };
    const findings = checkPostBundle({ ...pair(), he });
    expect(findings.find((f) => f.where === "he.terms")?.level).toBe("warning");
    expect(errorsOf({ ...pair(), he })).toEqual([]);
  });

  it("ends the report with the verdict line", () => {
    expect(formatFindings([])).toBe("\nOK. 0 warning(s).");
    expect(formatFindings([{ level: "error", where: "en.title", msg: "missing" }])).toBe("ERROR  en.title: missing\n\n1 error(s). Fix before saving.");
  });
});

describe("the page title in search results (seoTitle, 1.12.2026)", () => {
  const long = "אנחנו צריכים אנקורה: על הסנדלר והמשימות שנשארות ללילה";
  const withHe = (over: Record<string, unknown>) => ({ ...pair(), he: { ...pair().he, ...over } });

  it("refuses a title over 51 characters with no seoTitle, and says what to add", () => {
    const errs = errorsOf(withHe({ title: long }));
    expect(errs.some((e) => e.startsWith("he.seoTitle: missing") && e.includes("51 characters or fewer"))).toBe(true);
  });

  it("treats an empty seoTitle as missing, as the server stores it", () => {
    expect(errorsOf(withHe({ title: long, seoTitle: "  " })).some((e) => e.startsWith("he.seoTitle: missing"))).toBe(true);
  });

  it("accepts a long title with a seoTitle of 51 or fewer", () => {
    expect(errorsOf(withHe({ title: long, seoTitle: "אנחנו צריכים אנקורה: הסנדלר והמשימות של הלילה" }))).toEqual([]);
  });

  it("refuses a seoTitle over 51, with an exclamation mark, or with a dash", () => {
    const errs = errorsOf(withHe({ title: long, seoTitle: "א".repeat(52) + "! \u2014" }));
    expect(errs.some((e) => e.startsWith("he.seoTitle: 55 characters, the limit is 51"))).toBe(true);
    expect(errs).toContain("he.seoTitle: no exclamation marks");
    expect(errs.some((e) => e.startsWith("he.*: em dash"))).toBe(true);
  });

  it("needs nothing for a title that already fits", () => {
    expect(errorsOf(withHe({ title: "כותרת קצרה שמתאימה לתוצאות החיפוש" }))).toEqual([]);
  });
});
