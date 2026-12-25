#!/usr/bin/env bash
# Run in a protected CI job. PROJECT selects a linked name or an initialized app.
set -euo pipefail
# The signer must use trusted CLI code and fixed arguments. Never execute the
# application's build scripts here. KIVRI_BASELINE is the protected native
# build record. Set KIVRI_CHANGE and approve KIVRI_REVIEW outside the build.
# KIVRI_COMMIT defaults to GITHUB_SHA or CI_COMMIT_SHA.
export KIVRI_REQUIRE_PREPARED=1
if [[ -n "${KIVRI_EXPORT:-}" ]]; then
  # The signing job can export without credentials for the management API.
  unset CODEPUSH_SERVER_URL CODEPUSH_ACCESS_KEY
else
  : "${CODEPUSH_SERVER_URL:?}" "${CODEPUSH_ACCESS_KEY:?}"
  [[ "$CODEPUSH_SERVER_URL" == https://* ]] || { echo "CI requires HTTPS" >&2; exit 1; }
fi
if [[ -z "${CODEPUSH_PRIVATE_KEY_PATH:-}" && -z "${CODEPUSH_KMS_KEY_ID:-}" ]]; then
  echo "CI requires a release signer in CODEPUSH_PRIVATE_KEY_PATH or CODEPUSH_KMS_KEY_ID" >&2
  exit 1
fi

if [[ -n "${PROJECT:-}" ]]; then
  [[ -z "${APP:-}" ]] || { echo "Choose PROJECT or APP" >&2; exit 1; }
  args=(push "$PROJECT")
  if [[ -n "${DEPLOYMENT:-}" ]]; then args+=(--deployment "$DEPLOYMENT"); fi
else
  # Preserve explicit CI targets without allowing a missing runtime to select legacy delivery.
  : "${APP:?}" "${DEPLOYMENT:?}" "${PLATFORM:?}" "${RUNTIME:?}" "${VERSION:?}" "${PROJECT_DIR:?}"
  args=(release-react "$APP" "$DEPLOYMENT")
fi

args+=(--rollout "${ROLLOUT:-10}" --json)
if [[ -n "${KIVRI_EXPORT:-}" ]]; then args+=(--out "$KIVRI_EXPORT"); fi
if [[ -n "${PROJECT_DIR:-}" ]]; then args+=(--project-dir "$PROJECT_DIR"); fi
if [[ -n "${PLATFORM:-}" ]]; then args+=(--platform "$PLATFORM"); fi
if [[ -n "${RUNTIME:-}" ]]; then args+=(--runtime "$RUNTIME"); fi
if [[ -n "${VERSION:-}" ]]; then args+=(--target-binary-version "$VERSION"); fi
if [[ -n "${ALLOW_DEPLOYMENTS:-}" ]]; then args+=(--allow-deployments "$ALLOW_DEPLOYMENTS"); fi
if [[ -n "${AUDIENCE:-}" ]]; then args+=(--audience "$AUDIENCE"); fi
if [[ -n "${SEQUENCE:-}" ]]; then args+=(--sequence "$SEQUENCE"); fi
if [[ -n "${DESCRIPTION:-}" ]]; then args+=(--description "$DESCRIPTION"); fi
exec node "$(dirname "$0")/../cli/bin/kivri.mjs" "${args[@]}" "$@"
