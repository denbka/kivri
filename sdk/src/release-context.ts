import type { Entry, Journal, Options } from './types';

export type ReleaseContext = {
  phase: 'unknown' | 'embedded' | 'trial' | 'starting' | 'confirmed';
  label?: string;
  packageHash?: string;
  sequence?: number;
  tags: Record<string, string>;
};

// Diagnostic hints only. Never copy a journal object, profile, exception or
// installation identifier into a monitoring provider's scope.
export function releaseContext(
  options: Options,
  journal?: Journal,
  ready = false,
): ReleaseContext {
  const tags: Record<string, string> = {};
  if (options.platform === 'ios' || options.platform === 'android')
    tags['kivri.platform'] = options.platform;
  if (options.runtime && /^[\w-][\w.-]{0,99}$/.test(options.runtime))
    tags['kivri.runtime'] = options.runtime;
  if (
    /^\d+\.\d+(?:\.\d+)?(?:[-+][\w.+-]+)?$/.test(options.appVersion) &&
    options.appVersion.length <= 100
  )
    tags['kivri.binary'] = options.appVersion;

  const entry = journal?.trial ?? journal?.good;
  let phase: ReleaseContext['phase'] = 'unknown';
  if (journal && !(journal.trial && journal.failed)) {
    if (!entry) phase = 'embedded';
    else if (validEntry(entry))
      phase = journal.trial ? 'trial' : ready ? 'confirmed' : 'starting';
  }
  tags['kivri.phase'] = phase;
  if (!entry || phase === 'unknown') return { phase, tags };
  const { label, hash: packageHash, sequence } = entry;
  tags['kivri.label'] = label;
  tags['kivri.package'] = packageHash;
  tags['kivri.sequence'] = String(sequence);
  return { phase, label, packageHash, sequence, tags };
}

function validEntry(entry: Entry) {
  return (
    typeof entry.label === 'string' &&
    /^v[1-9]\d{0,12}$/.test(entry.label) &&
    typeof entry.hash === 'string' &&
    /^[a-f0-9]{64}$/.test(entry.hash) &&
    Number.isSafeInteger(entry.sequence) &&
    entry.sequence > 0
  );
}
