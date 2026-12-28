#!/usr/bin/env bash
# Assembles report_template.html from the built frontend, exactly the way
# release.yml / release-candidate.yml ship it. Single source of truth so the
# E2E smoke test exercises the same artifact a real release would produce.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app_template="$repo_root/src/frontend-app/dist/src/assets/app-template.html"
app_js="$repo_root/src/frontend-app/dist/app.js"
out="${1:-$repo_root/report_template.html}"

if [ ! -f "$app_template" ] || [ ! -f "$app_js" ]; then
  echo "Frontend build output not found (expected $app_template and $app_js)." >&2
  echo "Run 'npm run build' in src/frontend-app first." >&2
  exit 1
fi

# head -n -4 isn't portable (BSD head rejects negative counts), so compute the
# line count to keep explicitly instead.
total_lines=$(wc -l < "$app_template")
keep_lines=$((total_lines - 4))

{
  head -n "$keep_lines" "$app_template"
  echo ''
  cat "$app_js"
  echo ''
  echo '</script>'
  echo '</body>'
  echo '</html>'
} > "$out"

echo "Wrote $out"
