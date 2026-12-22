import type { Metadata } from "next";
import { ogBase } from "@/lib/seo-meta";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MDXRemote } from "next-mdx-remote-client/rsc";
import remarkGfm from "remark-gfm";
import { getDictionary, type Locale } from "@/content";
import { POST_PROOF } from "@/content/customer-stories/proof";
import { storiesUi } from "@/content/customer-stories/ui";
import { SITE_URL } from "@/lib/site";
import { getPostBySlug, getAllPostSlugs, getRelatedPosts, coverPositionClass, getBlogTranslationPairs } from "@/lib/blog";
import { withLocale } from "@/lib/nav";
import { WideContainer } from "@/components/ui/WideContainer";
import { MonoLabel } from "@/components/ui/MonoLabel";
import { Breadcrumbs } from "@/components/sections/Breadcrumbs";
import { BlogCard } from "@/components/sections/BlogCard";
import { FinalCTA } from "@/components/sections/FinalCTA";
import { Reveal } from "@/components/motion/Reveal";
import { JsonLd } from "@/components/seo/JsonLd";
import { ProofQuote } from "@/components/sections/ProofQuote";
import { PageFAQ } from "@/components/sections/PageFAQ";
import { authorNode, faqPageNode, orgRef, WEBSITE_ID } from "@/lib/schema";

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  const locale = params.locale === "en" ? "en" : "he";
  return getAllPostSlugs(locale).map((slug) => ({ slug }));
}

export async function generateMetadata(
  props: {
    params: Promise<{ locale: string; slug: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const locale = params.locale === "en" ? "en" : "he";
  const post = getPostBySlug(locale as Locale, params.slug);
  if (!post) return {};
  const other = locale === "he" ? "en" : "he";
  const translated = getBlogTranslationPairs()[`${locale}/${post.slug}`] ?? null;

  return {
    // seoTitle, when set, is a shorter <title> for search results (they cut
    // around 60 characters). The H1, Open Graph and BlogPosting keep the full title.
    title: `${post.seoTitle || post.title} | Ankora`,
    description: post.excerpt,
    alternates: {
      canonical: `/${locale}/blog/${post.slug}`,
      // hreflang only when the other language really has this post; slugs differ
      // per locale, so the pair comes from the posts' translationOf (lib/blog.ts).
      ...(translated
        ? {
            languages: {
              [locale]: `/${locale}/blog/${post.slug}`,
              [other]: `/${other}/blog/${translated}`,
              "x-default": locale === "he" ? `/he/blog/${post.slug}` : `/he/blog/${translated}`,
            },
          }
        : {}),
    },
    openGraph: {
      ...ogBase(locale, `/blog/${post.slug}`),
      title: post.title,
      description: post.excerpt,
      type: "article",
      publishedTime: post.publishedAt,
      modifiedTime: post.updatedAt || post.publishedAt,
      ...(post.coverImage ? { images: [post.coverImage] } : {}),
    },
  };
}

function formatDate(dateStr: string, locale: Locale) {
  try {
    return new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(new Date(dateStr));
  } catch {
    return dateStr;
  }
}


/**
 * Three of the four posts open with an `# ` heading repeating the frontmatter title,
 * so the page rendered two `h1`s and the title twice as body copy. The duplicate is
 * dropped when it matches, and any other `h1` the body might carry is demoted, because
 * the page's own title is the only first-level heading a post can have.
 */
function stripDuplicateTitle(content: string, title: string) {
  const norm = (v: string) => v.replace(/\\/g, "").replace(/\s+/g, " ").trim();
  return content.replace(/^\s*#\s+(.+?)\s*$/m, (match, heading: string) =>
    norm(heading) === norm(title) ? "" : match
  );
}

/**
 * GitHub-flavoured Markdown, so the comparison tables several posts carry render as
 * tables. Without it MDX printed them as one line of pipes, which neither readers nor
 * answer engines could read as a comparison.
 */
const MDX_OPTIONS = { mdxOptions: { remarkPlugins: [remarkGfm] } };

const MDX_COMPONENTS = {
  h1: (props: React.ComponentProps<"h2">) => <h2 {...props} />,
};

/**
 * A post reads like the rest of the publication: the same reading engine as the three
 * SEO pages, via the `.longform` scope, so a post and a category page feel like one
 * site rather than two.
 *
 * The hero image sits **below** the title, never behind it. Text over photography
 * cannot be contrast-audited, and a right-to-left headline over a left-to-right
 * composition crops wrongly in one of the two locales.
 *
 * This replaces a forked pair, the /he half of which had never been written — the page
 * rendered the pre-redesign cream theme under /he too.
 */
export default async function BlogPostPage(
  props: {
    params: Promise<{ locale: string; slug: string }>;
  }
) {
  const params = await props.params;
  const locale = (params.locale === "en" ? "en" : "he") as Locale;
  const dict = getDictionary(locale);
  const post = getPostBySlug(locale, params.slug);

  if (!post || post.draft) notFound();

  const related = getRelatedPosts(locale, post);

  // Two internal links at the end of every post: the category page and the
  // customer stories, in the post's language. The link text is each page's
  // own heading. A link the post's body already carries is left out, so the
  // page never links the same destination twice from its content (the closing
  // CTA goes to /contact, which is not one of these).
  const ankoraLinks = [
    { path: "/personal-operations-management", label: dict.pages.personalOperationsManagement.title },
    { path: "/customer-stories", label: storiesUi(locale).h1 },
  ].filter((l) => !post.content.includes(`/${locale}${l.path}`));
  const base = SITE_URL;
  const categoryLabel = dict.blog.categories[post.category] || post.category;

  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.excerpt,
    datePublished: post.publishedAt,
    dateModified: post.updatedAt || post.publishedAt,
    inLanguage: locale,
    ...(post.coverImage ? { image: post.coverImage.startsWith("http") ? post.coverImage : `${base}${post.coverImage}` } : {}),
    // A named author is a person, not an organisation. Posts without one are
    // written by Ankora itself.
    author:
      post.author && post.author !== "Ankora"
        ? authorNode(post.author, locale)
        : orgRef,
    publisher: orgRef,
    isPartOf: { "@id": WEBSITE_ID },
    mainEntityOfPage: { "@type": "WebPage", "@id": `${base}/${locale}/blog/${post.slug}` },
  };

  return (
    <>
      <JsonLd id="blogpost-schema" data={articleSchema} />
      {/* Built from the same items the page renders below, never from anything else. */}
      {post.faq.length > 0 && <JsonLd id="faq-schema" data={faqPageNode(post.faq)} />}

      <section className="relative overflow-hidden pb-10 pt-40 md:pt-48">
        <WideContainer className="relative z-[1]">
          <div className="mx-auto max-w-[900px]">
            <Breadcrumbs
              locale={locale}
              items={[
                { label: dict.nav.home, href: "/" },
                { label: dict.blog.eyebrow, href: "/blog" },
                { label: post.title },
              ]}
            />

            <Reveal delay={0.06}>
              <div className="mt-8">
                <MonoLabel script="latin" size={10} tracking="0.12em" className="text-gold">
                  {post.category.replace(/-/g, " ").toUpperCase()}
                </MonoLabel>
              </div>
            </Reveal>

            <Reveal delay={0.12}>
              <h1 className="mt-4 max-w-[26ch] text-[clamp(1.95rem,3.8vw,3rem)] font-extralight leading-[1.2] tracking-[-0.03em] text-cream">
                {post.title}
              </h1>
            </Reveal>

            <Reveal delay={0.18}>
              <div className="mt-6 flex flex-wrap items-center gap-2.5">
                {/* Tracking is a property of the string. A Latin name keeps it on both
                    pages; a Hebrew name ("אריאל אוטניק", set by the blog agent) drops it,
                    or its letters are pulled apart. The date follows the page language. */}
                <MonoLabel script={/[\u0590-\u05FF]/.test(post.author) ? "content" : "latin"} className="text-muted">
                  {post.author}
                </MonoLabel>
                <MonoLabel aria-hidden className="text-line">·</MonoLabel>
                <MonoLabel className="text-muted">
                  <time dateTime={post.publishedAt}>{formatDate(post.publishedAt, locale)}</time>
                </MonoLabel>
                <MonoLabel aria-hidden className="text-line">·</MonoLabel>
                <MonoLabel className="text-muted">
                  {post.readingMinutes} {dict.blog.minRead}
                </MonoLabel>
              </div>
            </Reveal>
          </div>
        </WideContainer>
      </section>

      <WideContainer>
        <div className="mx-auto max-w-[900px]">
          {post.coverImage && (
            <Reveal>
              <figure className="m-0">
                {/* The cover is the post's largest paint, so it is preloaded and loads
                    eagerly at high priority (lazy-loading would delay LCP). Covers
                    are uploaded into /public/blog, so next/image can resize them;
                    remotePatterns is deliberately unset (next.config.mjs), and any
                    other source falls back to a plain <img>. The alt is the post
                    title: the covers illustrate the post rather than show a
                    specific scene, and an empty alt hid them from image search. */}
                {post.coverImage.startsWith("/") ? (
                  <div className="relative aspect-[16/7] w-full overflow-hidden outline outline-1 outline-[rgba(243,234,219,0.11)]">
                    <Image
                      src={post.coverImage}
                      alt={post.title}
                      fill
                      preload
                      loading="eager"
                      fetchPriority="high"
                      sizes="(min-width: 1024px) 900px, 100vw"
                      className={`object-cover ${coverPositionClass(post.coverImagePosition)}`}
                    />
                  </div>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={post.coverImage}
                    alt={post.title}
                    className={`aspect-[16/7] w-full object-cover outline outline-1 outline-[rgba(243,234,219,0.11)] ${coverPositionClass(post.coverImagePosition)}`}
                  />
                )}
              </figure>
            </Reveal>
          )}

          <div className="longform mt-[clamp(28px,4vw,44px)]">
            <MDXRemote
              source={stripDuplicateTitle(post.content, post.title)}
              components={MDX_COMPONENTS}
              options={MDX_OPTIONS}
            />
          </div>

          {POST_PROOF[post.slug] && (
            <ProofQuote
              locale={locale}
              placement={POST_PROOF[post.slug]}
              className="mt-[clamp(40px,5vw,64px)]"
            />
          )}

          {post.faq.length > 0 && (
            <section className="mt-[clamp(40px,5vw,64px)]" aria-labelledby="post-faq">
              <h2
                id="post-faq"
                className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-extralight leading-[1.25] tracking-[-0.02em] text-cream"
              >
                {dict.blog.faqTitle}
              </h2>
              <PageFAQ items={post.faq} />
            </section>
          )}

          {ankoraLinks.length > 0 && (
            <nav
              aria-label="Ankora"
              className="mt-[clamp(40px,5vw,64px)] border-t border-[rgba(243,234,219,0.12)] pt-[22px]"
            >
              <MonoLabel size={10} className="text-muted">
                Ankora
              </MonoLabel>
              <ul className="mt-3 flex flex-col gap-1">
                {ankoraLinks.map((l) => (
                  <li key={l.path}>
                    <Link
                      href={withLocale(locale, l.path)}
                      className="inline-flex min-h-[44px] items-center text-[1.05rem] font-light text-cream underline decoration-[rgba(243,234,219,0.25)] underline-offset-4 transition-colors hover:text-gold hover:decoration-gold"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <div className="mt-[clamp(40px,5vw,64px)] border-t border-[rgba(243,234,219,0.12)] pt-6">
            <Link
              href={withLocale(locale, "/blog")}
              className="inline-flex min-h-[44px] items-center transition-colors hover:text-gold"
            >
              <MonoLabel className="text-muted transition-colors hover:text-gold">
                {locale === "he" ? "←" : "→"} {dict.blog.backToBlog}
              </MonoLabel>
            </Link>
          </div>

          {related.length > 0 && (
            <section className="mt-[clamp(40px,5vw,64px)] border-t border-[rgba(243,234,219,0.12)] pt-[22px]">
              <MonoLabel size={10} className="text-muted">
                {dict.blog.relatedTitle}
              </MonoLabel>
              <div className="mt-4 flex flex-col gap-px">
                {related.slice(0, 3).map((r) => (
                  <BlogCard key={r.slug} post={r} dict={dict} locale={locale} variant="related" />
                ))}
              </div>
            </section>
          )}
        </div>
      </WideContainer>

      <FinalCTA dict={dict} locale={locale} />
    </>
  );
}
