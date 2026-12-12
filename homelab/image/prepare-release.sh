#!/bin/sh
# Assemble a disposable, verified upstream build context. Never build the old fork tree.
set -eu
root="$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)"
context="${1:?usage: prepare-release.sh NEW_CONTEXT_DIR [RELEASE_ARCHIVE]}"
commit=0f68edcaed4adacaf1ce2df4d887bf603949b664
sha256=858b7cfff3c2d27149f4f6b3adee5ad37d554320848359193d090aa791edd43b
# Validate all four helper pins before downloading the release or starting BuildKit.
if ! grep -Eo '[[:xdigit:]]{48,}' "$root/homelab/Dockerfile" |
  awk 'length != 64 { exit 1 } END { if (NR != 4) exit 1 }'; then
  echo 'Expected four SHA-256 helper pins in homelab/Dockerfile' >&2
  exit 1
fi
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
archive="${2:-$scratch/source.tar.gz}"
if [ "$#" -lt 2 ]; then
  curl --fail --silent --show-error --location --retry 3 --max-time 600 \
    "https://codeload.github.com/openclaw/openclaw/tar.gz/$commit" -o "$archive"
fi
printf '%s  %s\n' "$sha256" "$archive" | sha256sum -c - >/dev/null
# mkdir deliberately fails for a pre-existing destination.
mkdir "$context"
tar -xzf "$archive" -C "$context" --strip-components=1
test ! -e "$context/src/gateway/server-a2a-ingress.ts"
cp "$root/homelab/image/server-a2a-ingress.ts" "$context/src/gateway/"
git -C "$context" apply --check "$root/homelab/image/openclaw-release.patch"
git -C "$context" apply "$root/homelab/image/openclaw-release.patch"
mkdir "$context/homelab-release-validation"
cp "$root/homelab/config/openclaw.json" "$context/homelab-release-validation/openclaw.json"
cp "$root/homelab/image/server-a2a-ingress.test.ts" "$context/src/gateway/"
# Run network-free A2A tests while the release build still has dev dependencies.
sed '/^FROM build AS runtime-build-output/i\
RUN --network=none node --import tsx --test src/gateway/server-a2a-ingress.test.ts\
' "$context/Dockerfile" > "$scratch/Dockerfile"
# Inherit upstream runtime packaging, then restore the existing Kubernetes entrypoint and tools.
printf '%s\n' '# syntax=docker/dockerfile:1.7' > "$context/Dockerfile"
cat "$scratch/Dockerfile" "$root/homelab/Dockerfile" >> "$context/Dockerfile"
