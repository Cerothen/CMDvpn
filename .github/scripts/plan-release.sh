#!/usr/bin/env bash
# Decides what release.yml does and prints it as name=value lines.
# Env: STABLE (true on main), INPUT_TAG (run by hand), and GitHub's GITHUB_REF, GITHUB_REF_NAME, GITHUB_EVENT_NAME.
set -euo pipefail
exists() { git rev-parse -q --verify "refs/tags/$1" >/dev/null; }
now="v$(date -u +%Y.%m.%d.%H%M)"
file=$({ find docs/releases -name 'v*.md' 2>/dev/null || true; } | sort -V | tail -n 1) # empty before the first release
newest=$(basename "$file" .md)
run=true publish=true prerelease=true tag=""
if [ "${STABLE:-}" = true ]; then
  # Notes that have no release yet belong to this one. Otherwise it is named after this moment, with the newest notes.
  prerelease=false
  if [ -n "$newest" ] && ! exists "$newest"; then tag=$newest; else tag=$now; fi
elif [[ "${GITHUB_REF:-}" == refs/tags/* ]]; then tag=$GITHUB_REF_NAME
elif [ -n "${INPUT_TAG:-}" ]; then tag=$INPUT_TAG
elif [ "${GITHUB_EVENT_NAME:-}" != push ]; then tag=$now publish=false # dry run
elif [ -z "$newest" ] || exists "$newest"; then run=false # only published notes were edited
elif git merge-base --is-ancestor HEAD refs/remotes/origin/main 2>/dev/null; then run=false # main was updated too, and releases it
else tag=$newest
fi
if [ "$run" = true ] && ! [[ "$tag" =~ ^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{4}$ ]]; then
  echo "Invalid tag \"$tag\". It must look like v2026.12.27.1430." >&2; exit 1
fi
notes=""
if [ -n "$tag" ] && [ -f "docs/releases/$tag.md" ]; then notes="docs/releases/$tag.md"
elif [ "$prerelease" = false ]; then notes=$file; fi
printf '%s\n' "run=$run" "publish=$publish" "prerelease=$prerelease" "tag=$tag" "notes=$notes"
