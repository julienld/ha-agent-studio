#!/usr/bin/env bash
# Called only on a trusted main release after both native test jobs passed.
set -euo pipefail
: "${VERSION:?}" "${IMAGE:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_SHA:?}" "${GITHUB_OUTPUT:?}"
check() { python3 scripts/check_image.py "$1" --revision "$GITHUB_SHA" --version "$VERSION"; }
on_main() { test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"; }
on_main || { echo "main moved; leave publication to the newer workflow"; exit 1; }

export DOCKER_CONFIG="$(mktemp -d)"
anonymous="$(mktemp -d)"
trap 'docker logout ghcr.io >/dev/null 2>&1' EXIT
echo "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
unset GH_TOKEN
candidate="ci-$GITHUB_RUN_ID"
docker buildx imagetools create --tag "$IMAGE:$candidate" \
    "$IMAGE:$candidate-amd64" "$IMAGE:$candidate-aarch64"

# GHCR creates new packages as private. Allow time for the owner to make
# just this package public. Never advertise an image HA cannot retrieve.
deadline=$((SECONDS + 600))
until digest=$(check "$candidate"); do
    if (( SECONDS >= deadline )); then
        echo "::error::No verified public image. Check the package visibility and the OCI labels."
        exit 1
    fi
    echo "Waiting for anonymous registry access to $IMAGE:$candidate"
    sleep 15
done

# A retry can finish an existing release but must not replace its contents.
if docker buildx imagetools inspect "$IMAGE:$VERSION" > /dev/null 2>"$DOCKER_CONFIG/inspect.err"; then
    digest=$(check "$VERSION")
else
    if ! grep -Eiq 'not found|manifest unknown' "$DOCKER_CONFIG/inspect.err"; then
        cat "$DOCKER_CONFIG/inspect.err" >&2
        exit 1
    fi
    on_main
    docker buildx imagetools create --tag "$IMAGE:$VERSION" "$IMAGE@$digest"
fi
test "$(check "$VERSION")" = "$digest"
for platform in linux/amd64 linux/arm64; do
    docker --config "$anonymous" pull --quiet --platform "$platform" "$IMAGE:$VERSION"
done
on_main
docker buildx imagetools create --tag "$IMAGE:latest" "$IMAGE@$digest"
test "$(check latest)" = "$digest"
echo "digest=$digest" >> "$GITHUB_OUTPUT"
echo "Verified public $IMAGE:$VERSION and :latest for linux/amd64 and linux/arm64 at $digest" >> "$GITHUB_STEP_SUMMARY"
