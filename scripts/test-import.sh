#!/bin/bash
# Reads an Instagram post on your live site without adding anything (calls /extract only).
# Usage: SITE=https://your-site.vercel.app IMPORT_TOKEN=... bash scripts/test-import.sh "https://www.instagram.com/p/..."
: "${SITE:?Set SITE to your site address}"
: "${IMPORT_TOKEN:?Set IMPORT_TOKEN}"
[ $# -eq 0 ] && { echo "Give at least one Instagram link"; exit 1; }
for URL in "$@"; do
  echo "=== $URL"
  printf '{"url":"%s","token":"%s"}' "$URL" "$IMPORT_TOKEN" | curl -sS --max-time 70 -X POST "${SITE%/}/api/instagram/extract" \
    -H "Content-Type: application/json" --data-binary @- -w "\nHTTP %{http_code}, %{time_total}s\n"
done
