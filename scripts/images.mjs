// Verify a separately pinned, closed-network delivery. Only an explicit --load
// may import missing images. Never pull, replace a tag or start a container.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const roles = [
  'admin',
  'backup-postgres',
  'backup-sqlite',
  'database',
  'postgres',
  'sqlite',
];
export const imageFiles = [
  'images.tar.gz',
  'sqlite.json',
  'postgres.json',
  ...roles.map((role) => role + '.cdx.json'),
];
export const version = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

export async function checksum(file) {
  assert(lstatSync(file).isFile(), 'Expected a regular file');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export function composeImages(images, provider) {
  const role = (name) => ({
    image: images[name].tag,
    platform: images[name].platform,
    pull_policy: 'never',
  });
  return {
    services: {
      admin: role('admin'),
      codepush: role(provider),
      backup: role('backup-' + provider),
      ...(provider === 'postgres' ? { postgres: role('database') } : {}),
    },
  };
}

function local(...args) {
  const { HOME, PATH, DOCKER_CONTEXT, DOCKER_HOST, DOCKER_CONFIG } = process.env;
  assert(!DOCKER_HOST || /^(unix|npipe):\/\//.test(DOCKER_HOST), 'Use a local Docker daemon');
  return execFileSync('docker', args, {
    env: { HOME, PATH, DOCKER_CONTEXT, DOCKER_HOST, DOCKER_CONFIG },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: args[1] === 'load' ? 300000 : 30000,
  }).trim();
}

async function inventory(dir, pin) {
  assert(/^[a-f0-9]{64}$/.test(pin), 'Supply the trusted SHA-256 digest of images.json');
  assert(lstatSync(dir).isDirectory(), 'Choose the unmodified image directory');
  const report = join(dir, 'images.json');
  assert(lstatSync(report).isFile() && lstatSync(report).size < 65536, 'Invalid image inventory');
  const data = readFileSync(report);
  assert(
    createHash('sha256').update(data).digest('hex') === pin,
    'Image inventory differs from the trusted digest',
  );
  const manifest = JSON.parse(data);
  assert(
    manifest.format === 'kivri-images-v1' && manifest.version === version,
    'Use a matching Kivri kit',
  );
  const { images, files, platform } = manifest;
  assert.match(platform, /^linux\/(amd64|arm64)$/);
  assert.deepEqual(Object.keys(images).sort(), roles);
  assert.deepEqual(Object.keys(files).sort(), [...imageFiles].sort());
  assert.deepEqual(readdirSync(dir).sort(), [...imageFiles, 'images.json'].sort());
  for (const name of imageFiles) {
    assert((await checksum(join(dir, name))) === files[name], 'Checksum mismatch for ' + name);
  }
  const prefix = images.admin.tag.slice(0, -'admin'.length);
  const build = prefix.match(/^kivri:(\d+\.\d+\.\d+(?:-rc\.\d+)?)-[a-f0-9]{12}-$/);
  assert.equal(build?.[1], version, 'Different image version');
  for (const role of roles) {
    const row = images[role];
    assert.equal(row.tag, prefix + role, 'Mixed image builds');
    assert.match(row.id, /^sha256:[a-f0-9]{64}$/);
    assert.equal(row.platform, platform);
    const report = JSON.parse(readFileSync(join(dir, role + '.cdx.json'), 'utf8'));
    assert(
      report.bomFormat === 'CycloneDX' &&
        row.components > 0 &&
        report.components.length === row.components,
      'Review the inventory for ' + role,
    );
  }
  for (const provider of ['sqlite', 'postgres']) {
    const compose = JSON.parse(readFileSync(join(dir, provider + '.json'), 'utf8'));
    assert.deepEqual(compose, composeImages(images, provider), 'Unexpected Compose override');
  }
  return manifest;
}

function inspectLocal(manifest, inspect) {
  for (const role of roles) {
    const row = manifest.images[role];
    assert.equal(
      inspect(row.tag),
      row.id + ' ' + manifest.platform,
      'Unexpected local image ' + role,
    );
  }
}

function result({ platform }, loaded) {
  return { ok: true, version, platform, images: roles.length, loaded };
}

export async function verifyImages(dir, pin, inspect) {
  const manifest = await inventory(dir, pin);
  if (inspect) inspectLocal(manifest, inspect);
  return result(manifest, !!inspect);
}

// Produce only the verified tag, platform and pull policy for the new host.
// Never import arbitrary Compose fields from a media directory.
export async function offlineProfile(dir, pin, provider, requireLoaded = false) {
  assert(provider === 'sqlite' || provider === 'postgres');
  const manifest = await inventory(dir, pin);
  if (requireLoaded) checkLocal(manifest, local);
  const { images, platform } = manifest;
  return { platform, compose: composeImages(images, provider) };
}

export async function localImages(dir, pin, load, docker = local) {
  const manifest = await inventory(dir, pin);
  checkLocal(manifest, docker, load ? join(dir, 'images.tar.gz') : undefined);
  return result(manifest, true);
}

function checkLocal(manifest, docker, archive) {
  assert.match(
    docker('context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}'),
    /^(unix|npipe):\/\//,
    'Use a local Docker daemon',
  );
  const inspect = (tag) =>
    docker('image', 'inspect', '--format', '{{.Id}} {{.Os}}/{{.Architecture}}', tag);
  if (archive) {
    let missing = false;
    for (const { tag, id } of Object.values(manifest.images)) {
      if (!docker('image', 'ls', '--quiet', tag)) missing = true;
      else
        assert.equal(
          inspect(tag),
          id + ' ' + manifest.platform,
          'Local tag conflict. Use a clean daemon.',
        );
    }
    if (missing) docker('image', 'load', '--input', archive);
  }
  inspectLocal(manifest, inspect);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [dir, pin, option, ...rest] = process.argv.slice(2);
    assert(
      dir &&
        pin &&
        (option === undefined || option === '--loaded' || option === '--load') &&
        !rest.length,
      'Usage: node scripts/images.mjs DIR TRUSTED_SHA256 [--load | --loaded]',
    );
    const report = option
      ? await localImages(dir, pin, option === '--load')
      : await verifyImages(dir, pin);
    console.log(JSON.stringify(report));
  } catch (error) {
    console.error(
      error instanceof assert.AssertionError
        ? error.message.split('\n')[0]
        : 'Cannot verify the image kit. Check files, digest and local Docker context.',
    );
    process.exitCode = 1;
  }
}
