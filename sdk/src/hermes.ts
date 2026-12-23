import { fromByteArray, toByteArray } from 'base64-js';
import { hash } from './verification';
import type { Entry, FileInfo, PatchPlan, Store } from './types';

const digest = /^[a-f0-9]{64}$/;
const mib = 1024 * 1024;
type Patch = { base: string; hash: string; size: number; embedded?: true; inline?: string };
export type HermesOffer = {
  file: FileInfo & { sizes: number[] };
  patches: Patch[];
  good?: Entry;
};

// Called only after checking the release signature and the target file manifest.
// Sizes and availability are transport hints, never authorization for a patch.
export function hermesOffer(
  file: FileInfo,
  signed: unknown,
  good?: Entry,
): HermesOffer | undefined {
  const { sizes, patchHashes } = file;
  if (
    file.size < 128 ||
    file.size > 32 * mib ||
    !Array.isArray(sizes) ||
    sizes.length !== file.chunks.length ||
    !sizes.every((n) => Number.isInteger(n) && n > 0 && n <= 131072) ||
    sizes.reduce((n, size) => n + size, 0) !== file.size ||
    !Array.isArray(patchHashes) ||
    patchHashes.length > 4
  )
    return;

  const patches: Patch[] = [];
  if (Array.isArray(signed) && signed.length <= 4) {
    for (const item of signed) {
      if (
        typeof item?.base !== 'string' ||
        !digest.test(item.base) ||
        !Number.isInteger(item.size) ||
        item.size < 28 ||
        item.size > mib ||
        item.size >= file.size ||
        (item.embedded !== undefined && item.embedded !== true)
      )
        continue;
      if (item.inline === undefined) {
        if (
          typeof item.hash === 'string' &&
          digest.test(item.hash) &&
          patchHashes.includes(item.hash)
        )
          patches.push(item);
      } else if (
        item.size <= 192 &&
        typeof item.inline === 'string' &&
        item.inline.length === 4 * Math.ceil(item.size / 3) &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(item.inline)
      ) {
        const bytes = toByteArray(item.inline);
        if (bytes.length === item.size) patches.push({ ...item, hash: hash(bytes) });
      }
    }
  }
  return { file: { ...file, sizes }, patches, good };
}

function missingCost(
  file: HermesOffer['file'],
  known: Record<string, boolean>,
  shared?: ReadonlySet<string>,
) {
  const seen = new Set<string>();
  let bytes = 0;
  file.chunks.forEach((id, i) => {
    if (known[id] === true || shared?.has(id) || seen.has(id)) return;
    seen.add(id);
    bytes += file.sizes[i];
  });
  return { bytes, requests: seen.size };
}

export async function restoreHermes(
  store: Store,
  { file, patches, good }: HermesOffer,
  known: Record<string, boolean>,
  request: (path: string, patchSize?: number) => Promise<Uint8Array>,
  sequence: number,
  signal?: AbortSignal,
  shared?: ReadonlySet<string>,
) {
  const cost = missingCost(file, known, shared);
  const result = { bytes: 0, applied: false };
  if (signal?.aborted || !store.applyHermes || !cost.bytes) return result;
  const { size, hash: target } = file;
  // Inline bytes are already here. Account for them in the receipt, but
  // compare only the traffic that is still needed to finish this transfer.
  const remaining = (p: Patch) => (p.inline ? 0 : p.size);
  const cheaper = (p: Patch) =>
    remaining(p) < cost.bytes || (p.size === cost.bytes && cost.requests > 1);
  try {
    let base = good?.bundleHash;
    let from = good?.sequence;
    let chosen = patches.find((p) => p.base === base && cheaper(p));
    const embedded = patches.find((p) => p.embedded && cheaper(p));
    const preferEmbedded = embedded && (!chosen || remaining(embedded) < remaining(chosen));
    if (base !== target && (!good || preferEmbedded)) {
      // A missing APK asset must not discard a valid patch for the current bundle.
      const digest = await store.embeddedHash?.().catch(() => undefined);
      if (digest === target || (embedded && digest === embedded.base)) {
        base = digest;
        from = undefined;
        chosen = embedded;
      }
    }
    if (signal?.aborted || !base || (base !== target && !chosen)) return result;
    const plan: PatchPlan = { base, from, size, target, sequence };
    if (base !== target && chosen) {
      plan.hash = chosen.hash;
      if (chosen.inline) {
        plan.data = chosen.inline;
        result.bytes = chosen.size;
      } else {
        const patch = await request('chunks/' + chosen.hash, chosen.size);
        if (patch.length <= mib) result.bytes = patch.length;
        if (signal?.aborted || patch.length !== chosen.size) return result;
        plan.data = fromByteArray(patch);
      }
    }
    result.applied = (await store.applyHermes(plan)) === target;
  } catch {
    // Stay in this transfer. A patch miss is not a failed delivery attempt.
    // The usual chunk requests still share its cancellation signal and deadline.
  }
  return result;
}
