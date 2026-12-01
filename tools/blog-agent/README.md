# Blog agent tools

Used by the `ankora-blog-post` Claude skill. Ariel or Hadas gives Claude raw content; Claude writes a Hebrew and an English post, a cover, and a LinkedIn post, and saves both posts to the blog as drafts with the runner's own identity. The team publishes from the admin, or (publish level) Claude publishes when asked.

## The main path: the Ankora MCP (since 28.11.2026)

The blog tools live on the Ankora MCP (`lib/mcp/blog-tools.ts`), the same connector the team already uses for the app. No token file, no browser, no file picker:

| Step | Tool |
|---|---|
| Check the bundle against the style guide | `blog_check_post` (same rules and words as `check-post.mjs`, from `lib/blog-check.mjs`) |
| Upload each cover | `blog_start_image_upload`, then `curl -sS -T cover-he.png <uploadUrl>`; the answer has the path. `blog_upload_image` (base64, up to 1.5MB) only where there is no shell |
| Save both languages as drafts, paired | `blog_save_post_pair`, with an `idempotencyKey`: one commit, one deploy |
| Fix one language | `blog_save_post` (works right after a create; it reads the branch, not the build) |
| Publish when asked | `blog_publish` with `pair: true` and `confirm: true`: both languages in one commit |
| Wait for the deploy | `blog_status` with `waitSeconds: 50` (and `pair: true`): live, public page, language toggle |
| Look things up | `blog_list_posts`, `blog_get_post` |

Who gets the tools is `BLOG_WRITERS` in Vercel (Production), next to `BLOG_AGENT_TOKENS` and read in `lib/blog-agent-auth.ts`:

```
BLOG_WRITERS="ariel@ankora.co.il:ariel:publish,hadas@ankora.co.il:hadas:publish"
```

The email is the person's Ankora sign-in. Anyone not listed does not see the blog tools at all. `draft` saves, checks, uploads and reads status, and cannot change a published post; `publish` may also publish and unpublish. The author on every post is the signed-in person. Saves, uploads, publishes and unpublishes are in the audit log (entity `BlogPost`). Deleting stays in the admin screen. The admin screen and its password are not used by the MCP and did not change.

## The fallback: `publish.mjs` with a personal token

For a runner without the Ankora MCP. Everything below still works as it did.

| File | What | Where it runs |
|---|---|---|
| `style-guide.md` | Structure, SEO/AIO/GEO, tone, banned words, discretion. Approved 11.10.2026 | read by Claude |
| `linkedin-guide.md` | Personal-profile LinkedIn post. Approved 11.10.2026 | read by Claude |
| `check-post.mjs` | Enforces the style guide. Errors stop the save. The rules are in `lib/blog-check.mjs`, shared with `blog_check_post` | cloud workspace (run from a checkout) |
| `cover-template.html`, `render-cover.mjs` | Covers: 2 or 3 light options per post for the site (style guide section 11), C on LinkedIn | cloud workspace (needs Chromium) |
| `publish.mjs` | The fallback: uploads covers, creates both drafts, pairs them | the runner's computer (needs only Node 18+) |

## The bundle

One folder per post, `<connected folder>/.blog-agent/<he-slug>/`:

```
post.json        the post, below
option-N-he.png  cover options, with preview.png to choose from
cover-he.png     site cover, Hebrew (the chosen option)
cover-en.png     site cover, English (the chosen option)
linkedin-he.png  LinkedIn image (template C)
linkedin.txt     LinkedIn text, ready to paste
publish.mjs      copied in, so the computer needs no checkout
state.json       written by publish.mjs: what is already done
```

`post.json`:

```json
{
  "author": "ariel",
  "allowComparisonTerms": false,
  "linkedinEnglish": false,
  "he": { "title": "", "seoTitle": "", "slug": "", "excerpt": "", "category": "", "tags": [], "content": "", "faq": [{ "q": "", "a": "" }] },
  "en": { "title": "", "seoTitle": "", "slug": "", "excerpt": "", "category": "", "tags": [], "content": "", "faq": [] },
  "linkedin": { "he": "", "en": "" },
  "cover": { "options": [{ "concept": "cards", "he": {}, "en": {} }], "chosen": 1 }
}
```

`author` is informational only. The server sets the author from the token.

## Tokens

One per person, minted with `node scripts/blog-agent-token.mjs <ariel|hadas> draft ~/Sites/.blog_agent_token`. Only the printed `person:scope:hash` line goes to `BLOG_AGENT_TOKENS` in Vercel (Production). See `lib/blog-agent-auth.ts`.

**Direct publishing**: Ariel and Hadas both publish (28.11.2026), so both are `publish` in `BLOG_WRITERS`. A new writer starts at `draft` and moves to `publish` after five posts in a row go out without a substantive fix: change that one word in Vercel, in `BLOG_WRITERS` (the MCP) and in `BLOG_AGENT_TOKENS` (the token). Nothing else changes.

## Things to know

- The server reads posts from the deployed build. A post written through the API exists for the API and the admin only after the deploy its commit triggers, about 1 to 2 minutes. `publish.mjs` keeps its own `state.json` for that reason. The MCP tools read the branch on GitHub instead, so they do not have this problem, and `blog_status` says when the deploy is done.
- On a computer that reaches the internet through a proxy (the shell Claude uses there does), `publish.mjs` re-runs itself with `NODE_USE_ENV_PROXY=1`, because Node's fetch ignores `HTTPS_PROXY` otherwise. Needs Node 22.21 or newer.
- `check-post.mjs` refuses a Hebrew line that opens with a Latin word: most renderers then lay it out left to right.
- LinkedIn: Claude can fill the post text in the runner's own Chrome, but the Chrome extension cannot upload a file from the computer. The runner drags `linkedin-he.png` into the composer.
- Covers: Claude designs 2 or 3 options in `cover.options`, `render-cover.mjs <bundle>` writes them and `preview.png`, the runner picks, then `render-cover.mjs <bundle> --pick N` writes the final images. Rules in the style guide, section 11.
- With `publish.mjs`, each saved post and each cover is one commit, so one post pair is four commits and four deploys. Through the MCP a pair is one commit (plus one per cover).
