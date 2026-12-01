export type BlogFinding = { level: "error" | "warning"; where: string; msg: string };

export type BlogBundleLocale = {
  title?: string;
  seoTitle?: string | null;
  slug?: string;
  excerpt?: string;
  category?: string;
  tags?: string[];
  content?: string;
  faq?: { q?: string; a?: string }[];
  [key: string]: unknown;
};

export type BlogBundle = {
  allowComparisonTerms?: boolean;
  he?: BlogBundleLocale;
  en?: BlogBundleLocale;
  linkedin?: { he?: string; en?: string };
  [key: string]: unknown;
};

export declare const BLOG_CATEGORIES: readonly string[];
export declare const EXCERPT_MAX: number;
export declare const TITLE_SUFFIX: string;
export declare const TITLE_TAG_MAX: number;
export declare const SEO_TITLE_MAX: number;
export declare function checkPostBundle(post: BlogBundle, options?: { requireHebrew?: boolean }): BlogFinding[];
export declare function formatFindings(findings: BlogFinding[]): string;
