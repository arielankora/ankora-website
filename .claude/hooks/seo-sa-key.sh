#!/usr/bin/env bash
#
# SessionStart hook: writes the read-only Google credential for the SEO
# agent to disk so the ga4 and gsc MCP servers in .mcp.json can authenticate.
#
# The credential is either a service account key ("type": "service_account")
# or an OAuth user credential ("type": "authorized_user", the ADC format that
# gcloud writes). Since 1.12.2026 it is the latter: the organization policy
# iam.managed.disableServiceAccountKeyCreation blocks service account keys,
# so it holds a refresh token for ariel@ankora.co.il limited to
# analytics.readonly and webmasters.readonly.
#
#   - ga4 (analytics-mcp) reads either type through google.auth.default.
#   - gsc (mcp-search-console) reads a service account from
#     GSC_CREDENTIALS_PATH, but a user credential only from its OAuth token
#     file, $GSC_CONFIG_DIR/token.json. It refreshes that token only when the
#     file carries an expiry, so the copy written there gets an expiry in the
#     past and is refreshed on first use.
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

# Check the shape without printing any of it.
kind=$(python3 -I - "$tmp" <<'PY' 2>/dev/null
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception:
    print("invalid"); sys.exit()
t = d.get("type") if isinstance(d, dict) else None
if t == "service_account" and d.get("private_key") and d.get("client_email"):
    print("service_account")
elif t == "authorized_user" and d.get("client_id") and d.get("client_secret") and d.get("refresh_token"):
    print("authorized_user")
else:
    print("invalid")
PY
)

if [ "$kind" != "service_account" ] && [ "$kind" != "authorized_user" ]; then
  rm -f "$tmp"
  echo "seo-sa-key: decoded value is not a service_account or authorized_user credential; not written." >&2
  exit 0
fi

chmod 600 "$tmp" && mv -f "$tmp" "$target"

gsc_dir="${dir}/gsc"
gsc_token="${gsc_dir}/token.json"
if [ "$kind" = "authorized_user" ]; then
  mkdir -p "$gsc_dir" && chmod 700 "$gsc_dir"
  if python3 -I - "$target" "$gsc_token" <<'PY' 2>/dev/null
import json, os, sys
d = json.load(open(sys.argv[1]))
d["expiry"] = "2000-01-01T00:00:00Z"
d.pop("token", None)
fd = os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    json.dump(d, f)
PY
  then
    :
  else
    echo "seo-sa-key: could not write the Search Console token file." >&2
  fi
else
  rm -f "$gsc_token"
fi

echo "seo-sa-key: ${kind} credential written to ${target} (mode 600)." >&2
exit 0
