#!/usr/bin/env bash
# Publishes the files in dist/ as the GitHub release $TAG, or updates that release if it exists.
# Env: TAG, NOTES (notes file, may be empty), PRERELEASE (true or false), GITHUB_SHA, GH_TOKEN.
set -euo pipefail
if [ "$PRERELEASE" = true ]; then kind=(--prerelease --latest=false); else kind=(--prerelease=false --latest); fi
if gh release view "$TAG" >/dev/null 2>&1; then
  gh release upload "$TAG" dist/* --clobber
  gh release edit "$TAG" "${kind[@]}" ${NOTES:+--notes-file "$NOTES"}
else
  if [ -n "$NOTES" ]; then notes=(--notes-file "$NOTES"); else notes=(--generate-notes); fi
  gh release create "$TAG" --title "CMDvpn $TAG" --target "$GITHUB_SHA" "${kind[@]}" "${notes[@]}" dist/*
fi
