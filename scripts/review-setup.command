#!/bin/sh
# Double-click in Finder: builds the store review copy and gives the app its login, asking for what it needs.
# See docs/STORE-REVIEW.md.
cd "$(dirname "$0")/.." || exit 1
PATH="$PATH:$HOME/.local/node/bin:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed on this computer. Tell Claude. Nothing was changed."
elif { [ -d node_modules/postgres ] && [ -d node_modules/wrangler ]; } || { echo "First run: installing what it needs (a few minutes)..." && npm ci --no-fund --no-audit; }; then
  node scripts/review-setup.mjs --prompt
else
  echo "The install failed (see above). Tell Claude. Nothing was changed."
fi
printf '\nPress Enter to close. '
read -r _
