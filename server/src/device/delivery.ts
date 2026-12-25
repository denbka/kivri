import { InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { App, Prisma, Release } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../packages/storage.service';
import { PackageArchive, isHashIgnored, sha256Hex } from '../packages/hash.util';
import { readSignatureFromZip, verifyJwtRs256, parsePublicKey } from '../packages/signing.util';
import { hermes, signedPatches } from './patches';
import { checkedMetadata } from './saved-data';
import { ensure, object } from './rules';

// Content-defined boundaries resynchronise after an insertion in a JS bundle.
const gear = Array.from({ length: 256 }, (_, i) =>
  parseInt(sha256Hex(String(i)).slice(0, 8), 16),
);

export function* blocks(bytes: Buffer) {
  let start = 0,
    state = 0;
  for (let i = 0; i < bytes.length; i++) {
    state = ((state << 1) + gear[bytes[i]]) >>> 0;
    const n = i + 1 - start;
    if (n >= 131072 || (n >= 16384 && (state & 32767) === 0)) {
      yield bytes.subarray(start, i + 1);
      start = i + 1;
      state = 0;
    }
  }
  if (start < bytes.length) yield bytes.subarray(start);
}

export async function indexPackage(
  zip: PackageArchive,
  prisma: PrismaService,
  storage: StorageService,
  transport?: { path: string; patches: Buffer[] },
) {
  const files: {
    path: string;
    hash: string;
    size: number;
    chunks: string[];
    sizes?: number[];
    patchHashes?: string[];
  }[] = [];
  const verified = new Set<string>();
  async function put(block: Buffer) {
    const hash = sha256Hex(block);
    if (verified.has(hash)) return hash;
    verified.add(hash);
    const existing = await prisma.chunk.findUnique({ where: { hash } });
    if (existing) {
      try {
        if (sha256Hex(await storage.read(existing.blobId)) === hash) return hash;
      } catch (error) {
        // Repair missing or corrupt bytes. Do not mask transient object store failures.
        if (!(
          error instanceof NotFoundException || error instanceof InternalServerErrorException
        ))
          throw error;
      }
    }
    const blobId = await storage.save(block);
    // Concurrent uploads can observe the same missing block. Only the winner keeps its object.
    if (existing) {
      const repaired = await prisma.chunk.updateMany({
        where: { hash, blobId: existing.blobId },
        data: { blobId },
      });
      if (!repaired.count) await storage.remove(blobId);
    } else {
      try {
        await prisma.chunk.create({ data: { hash, blobId } });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'))
          throw error;
        await storage.remove(blobId);
      }
    }
    return hash;
  }
  for (const [path, { content: data, hash: fileHash }] of zip.files) {
    if (isHashIgnored(path)) continue;
    ensure(/^CodePush\/[A-Za-z0-9._@+ /-]+$/.test(path), 'Invalid package file name');
    const chunks: string[] = [];
    const sizes: number[] = [];
    for (const block of blocks(data)) {
      chunks.push(await put(block));
      sizes.push(block.length);
    }
    const file = { path, hash: fileHash, size: data.length, chunks };
    if (transport?.path === path) {
      const patchHashes: string[] = [];
      for (const bytes of transport.patches) patchHashes.push(await put(bytes));
      files.push({ ...file, sizes, patchHashes });
    } else files.push(file);
  }
  return JSON.stringify(files);
}

export function strictMode() {
  return process.env.STRICT_DELIVERY === 'true';
}

export function assertScope(
  proof: string,
  app: App,
  dep: string,
  version: string,
  runtime: string,
  stored?: Pick<Release, 'sequence' | 'packageHash'>,
) {
  ensure(app.signingPublicKey, 'Register the signing key first');
  let claims: any;
  try {
    claims = verifyJwtRs256(proof, parsePublicKey(app.signingPublicKey));
  } catch {
    ensure(false, 'Signature rejected');
  }
  const s = claims.ota;
  if (stored)
    ensure(
      claims.contentHash === stored.packageHash && s?.sequence === stored.sequence,
      'Stored release differs from its signed hash or sequence',
    );
  ensure(
    object(s) &&
      s.app === app.name &&
      Array.isArray(s.deployments) &&
      s.deployments.includes(dep) &&
      s.appVersion === version &&
      s.runtime === runtime &&
      ['ios', 'android'].includes(s.platform),
    'Signature scope mismatch',
  );
  checkedMetadata(s);
  const now = Date.now() / 1000;
  ensure(
    Number.isSafeInteger(s.sequence) &&
      s.sequence > 0 &&
      Number.isSafeInteger(s.expires) &&
      s.expires > now &&
      Number.isSafeInteger(claims.iat) &&
      claims.iat <= now + 300 &&
      s.expires - claims.iat <= 90 * 86400,
    'Expired or invalid release metadata',
  );
  return s;
}

export function signedMetadata(
  zip: PackageArchive,
  app: App,
  dep: string,
  version: string,
  runtime?: string,
  expected: { proof?: unknown; sequence?: unknown; platform?: unknown; bsdiff?: unknown } = {},
) {
  const proof = readSignatureFromZip(zip);
  ensure(
    expected.proof == null || expected.proof === proof,
    'Release proof differs from archive',
  );
  if (!runtime) {
    ensure(expected.bsdiff === undefined, 'Patches require signed delivery');
    ensure(!strictMode(), 'Strict mode requires signed runtime metadata');
    if (proof) {
      let scoped = false;
      try {
        scoped = !!JSON.parse(Buffer.from(proof.split('.')[1], 'base64url').toString()).ota;
      } catch {
        /* legacy */
      }
      ensure(!scoped, 'runtime is required for scoped packages');
    }
    return {};
  }
  ensure(
    typeof runtime === 'string' &&
      /^[\w-][\w.-]{0,99}$/.test(runtime) &&
      proof &&
      proof.length < 16384 &&
      /^[\w-]+\.[\w-]+\.[\w-]+$/.test(proof),
    'Provide a valid runtime and signature',
  );
  const scope = assertScope(proof, app, dep, version, runtime);
  ensure(scope.rollback === undefined, 'Submit rollback authorization through rollback only');
  ensure(
    expected.sequence == null || expected.sequence === scope.sequence,
    'Sequence differs from archive',
  );
  ensure(
    expected.platform == null || expected.platform === scope.platform,
    'Platform differs from archive',
  );
  const bundle =
    'CodePush/' + (scope.platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle');
  const target = zip.files.get(bundle)?.content;
  ensure(target?.length, 'Missing ' + bundle);
  const patches = signedPatches(target, scope.bsdiff, expected.bsdiff);
  const transport = hermes(target) ? { path: bundle, patches } : undefined;
  return { proof, sequence: scope.sequence as number, runtime, transport };
}

export function reusable(src: Release, app: App, dep: string, version: string) {
  ensure(
    !app.signingPublicKey || (src.signed && src.signingKeyId === app.signingKeyId),
    'Package does not match the current key',
  );
  ensure(!strictMode() || src.proof, 'Signed runtime metadata required');
  if (src.proof && src.runtime) assertScope(src.proof, app, dep, version, src.runtime, src);
  return {
    proof: src.proof,
    sequence: src.sequence,
    runtime: src.runtime,
    manifest: src.manifest,
    audience: src.audience,
  };
}
