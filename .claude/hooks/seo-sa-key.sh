#!/usr/bin/env bash
#
# SessionStart hook: writes the read-only SEO service account key to disk
# so the ga4 and gsc MCP servers in .mcp.json can authenticate.
#
# Runs only in a Claude Code cloud session that has GCP_SEO_SA_KEY_B64 set
# (the ops cloud environment). Everywhere else it exits 0 and does nothing.
#
# Why a hook and not the environment's setup script: the setup script runs
# before the environment's variables are available and its result is cached,
# so the key would either be missing or frozen into the cached image.
#
# The key lands outside the repository, in $HOME/.config/gcp/seo-sa.json,
# mode 600. Its value is never printed. Messages go to stderr only.

set -u

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

if [ -z "${GCP_SEO_SA_KEY_B64:-}" ]; then
  echo "seo-sa-key: GCP_SEO_SA_KEY_B64 is not set; GA4 and Search Console tools will report a missing key." >&2
  exit 0
fi

umask 077
dir="${HOME}/.config/gcp"
target="${dir}/seo-sa.json"
tmp="${target}.tmp.$$"

mkdir -p "$dir" || { echo "seo-sa-key: could not create ${dir}" >&2; exit 0; }
chmod 700 "$dir" 2>/dev/null

if ! printf '%s' "$GCP_SEO_SA_KEY_B64" | base64 -d > "$tmp" 2>/dev/null; then
  rm -f "$tmp"
  echo "seo-sa-key: GCP_SEO_SA_KEY_B64 is not valid base64; key not written." >&2
  exit 0
fi

# A service account key is a JSON object with "type": "service_account".
# Check the shape without printing any of it.
if ! grep -q '"type"[[:space:]]*:[[:space:]]*"service_account"' "$tmp"; then
  rm -f "$tmp"
  echo "seo-sa-key: decoded value is not a service account JSON key; key not written." >&2
  exit 0
fi

chmod 600 "$tmp" && mv -f "$tmp" "$target"
echo "seo-sa-key: key written to ${target} (mode 600)." >&2
exit 0
