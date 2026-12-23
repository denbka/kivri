import type { Release, Signing } from './api';

export const approved = (r: Release) => r.approval === 'none' || r.approval === 'approved';
export const expired = (r: Release) => !!r.scope && r.scope.expires * 1000 <= Date.now();

export function trusted(r: Release, signing: Signing | null) {
  if (!signing) return false;
  if (!signing.enabled) return !r.runtime;
  return (
    !!r.signed &&
    !!r.signingKeyId &&
    (r.signingKeyId === signing.keyId ||
      (!!r.runtime && r.signingKeyId === signing.previousKeyId))
  );
}

export function releaseState(r: Release, live: boolean, signing: Signing | null) {
  if (r.approval === 'rejected') return 'rejected';
  if (expired(r)) return 'expired';
  if (r.stoppedAt) return 'stopped';
  if (!signing) return 'checkingKey';
  if (!trusted(r, signing)) return 'keyMismatch';
  if (r.approval === 'pending') return 'pendingReview';
  if (r.isDisabled) return 'disabled';
  return live ? 'live' : 'previous';
}

// The feed is newest first. A full, untargeted release covers older
// releases for this runtime only. Evaluate coverage before applying filters.
export function liveLabels(releases: Release[], signing: Signing | null) {
  const live = new Set<string>();
  const covered = new Set<string>();
  for (const r of releases) {
    const target = [r.runtime, r.appVersion, r.scope?.platform].join('|');
    if (
      !trusted(r, signing) ||
      !approved(r) ||
      r.stoppedAt ||
      r.isDisabled ||
      expired(r) ||
      covered.has(target)
    )
      continue;
    if ((r.rollout ?? 100) === 100 && !r.audience) covered.add(target);
    live.add(r.label);
  }
  return live;
}
