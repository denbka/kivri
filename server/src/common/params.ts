/**
 * Helpers to bridge the two CodePush acquisition dialects:
 *   - new API  (code-push >= 4.x): snake_case, `/v0.1/public/codepush/*`
 *   - legacy API (older clients):  camelCase, `/updateCheck`, `/reportStatus/*`
 */

/** First non-empty value among the given keys of an object. */
export function pick(
  obj: Record<string, unknown> | undefined,
  ...keys: string[]
): string | undefined {
  if (!obj) return undefined;
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && String(v) !== '') return String(v);
  }
  return undefined;
}

export function pickBool(
  obj: Record<string, unknown> | undefined,
  ...keys: string[]
): boolean | undefined {
  const raw = pick(obj, ...keys);
  if (raw === undefined) return undefined;
  return raw === 'true' || raw === '1';
}

/** Canonical, style-agnostic update payload. */
export interface UpdateInfo {
  isAvailable: boolean;
  isMandatory: boolean;
  appVersion: string;
  packageHash?: string;
  label?: string;
  packageSize?: number;
  description?: string;
  downloadUrl?: string;
  updateAppVersion?: boolean;
  shouldRunBinaryVersion?: boolean;
  isDisabled?: boolean;
  rollout?: number | null;
}

function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as Partial<T>;
}

/** New snake_case envelope: { update_info: { ... } } */
export function toSnakeEnvelope(info: UpdateInfo) {
  return {
    update_info: compact({
      is_available: info.isAvailable,
      is_mandatory: info.isMandatory,
      app_version: info.appVersion,
      target_binary_range: info.appVersion,
      package_hash: info.packageHash,
      label: info.label,
      package_size: info.packageSize,
      description: info.description,
      download_url: info.downloadUrl,
      update_app_version: info.updateAppVersion,
      should_run_binary_version: info.shouldRunBinaryVersion,
      is_disabled: info.isDisabled,
      rollout: info.rollout ?? undefined,
    }),
  };
}

/** Legacy camelCase envelope: { updateInfo: { ... } } */
export function toCamelEnvelope(info: UpdateInfo) {
  return {
    updateInfo: compact({
      isAvailable: info.isAvailable,
      isMandatory: info.isMandatory,
      appVersion: info.appVersion,
      target_binary_range: info.appVersion,
      packageHash: info.packageHash,
      label: info.label,
      packageSize: info.packageSize,
      description: info.description,
      downloadURL: info.downloadUrl,
      updateAppVersion: info.updateAppVersion,
      shouldRunBinaryVersion: info.shouldRunBinaryVersion,
      isDisabled: info.isDisabled,
      rollout: info.rollout ?? undefined,
    }),
  };
}
