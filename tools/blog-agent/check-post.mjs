#!/usr/bin/env node
// Check a post bundle against tools/blog-agent/style-guide.md before it is saved.
//
//   node tools/blog-agent/check-post.mjs <bundleDir>
//
// Prints one line per finding and exits 1 when there is any error.
// Errors stop the save. Warnings are reported to the person and the save goes on.
// No dependencies, so it runs anywhere Node 18+ does.
//
// The rules live in lib/blog-check.mjs (28.11.2026), shared with the Ankora
// MCP's blog_check_post, so both give the same findings in the same words.
import fs from "node:fs";
import path from "node:path";
import { checkPostBundle, formatFindings } from "../../lib/blog-check.mjs";

const bundle = path.resolve(process.argv[2] || "");
const post = JSON.parse(fs.readFileSync(path.join(bundle, "post.json"), "utf8"));
const findings = checkPostBundle(post);
console.log(formatFindings(findings));
process.exit(findings.some((f) => f.level === "error") ? 1 : 0);
