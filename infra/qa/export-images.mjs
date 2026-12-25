import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  createReadStream,
  createWriteStream,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import {
  checksum,
  composeImages,
  imageFiles,
  roles,
  verifyImages,
  version,
} from '../../scripts/images.mjs';

// Docker can write both the legacy tag list and an OCI index. Check what
// each importer can name before binding the bytes to the release inventory.
export function checkImageTags(images, manifest, index) {
  const expected = Object.values(images)
    .map((image) => image.tag)
    .sort();
  const normalize = (tag) => tag.replace(/^docker\.io\/library\//, '');
  const names = manifest.flatMap(({ RepoTags }) => {
    assert(Array.isArray(RepoTags) && RepoTags.length, 'Unexpected untagged Docker image');
    return RepoTags.map(normalize);
  });
  assert.deepEqual(names.sort(), expected, 'Unexpected archive tags');
  if (!index) return;

  assert.equal(index.schemaVersion, 2);
  const oci = index.manifests.map(({ annotations, digest, platform }) => {
    const ref = annotations?.['org.opencontainers.image.ref.name'];
    const full = annotations?.['io.containerd.image.name'];
    assert(ref || full, 'Unexpected unnamed OCI image');
    const tag = full ? normalize(full) : normalize(ref);
    if (ref) {
      assert(
        normalize(ref) === tag || tag === 'kivri:' + ref,
        'Inconsistent OCI image references',
      );
    }
    return { tag, digest, platform };
  });
  assert.deepEqual(oci.map((item) => item.tag).sort(), expected, 'Unexpected OCI tags');
  for (const { id, tag, platform } of Object.values(images)) {
    const saved = oci.find((item) => item.tag === tag);
    assert.equal(saved.digest, id, 'Unexpected platform manifest for ' + tag);
    assert.equal(
      saved.platform?.os + '/' + saved.platform?.architecture,
      platform,
      'Unexpected saved platform for ' + tag,
    );
  }
}

function checkSavedArchive(tar, images) {
  const read = (...args) =>
    execFileSync('tar', args, {
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
  const files = read('-tf', tar).split('\n');
  const metadata = (name) => JSON.parse(read('-xOf', tar, name));
  checkImageTags(
    images,
    metadata('manifest.json'),
    files.includes('index.json') ? metadata('index.json') : undefined,
  );
}

// On a containerd store the build tag identifies an index, which can include
// attestations. Saving --platform writes only the selected image manifest.
// Verify the original build tag and record exactly what the archive will load.
export function selectedImage(docker, row) {
  const inspect = (...args) =>
    docker([
      'image',
      'inspect',
      ...args,
      '--format',
      '{{.Id}} {{.Os}}/{{.Architecture}}',
      row.tag,
    ]);
  assert.equal(inspect(), row.id + ' ' + row.platform, 'Build tag changed before export');
  const [id, platform] = inspect('--platform', row.platform).split(' ');
  assert.equal(platform, row.platform);
  assert.match(id, /^sha256:[a-f0-9]{64}$/);
  return id;
}

// Save only the six named application images we just exercised. No Compose
// projects, databases, operator environment or test object stores are included.
export async function exportImages(docker, inventory, scratch, prefix) {
  const dir = join(inventory.path, 'bundle');
  mkdirSync(dir, { mode: 0o700 });
  const images = JSON.parse(readFileSync(join(inventory.path, 'images.json'), 'utf8'));
  const platform = images.admin.platform;
  assert.match(platform, /^linux\/(amd64|arm64)$/);
  assert.deepEqual(Object.keys(images).sort(), roles);
  const write = (name, data) => writeFileSync(join(dir, name), data, { flag: 'wx', mode: 0o600 });
  const save = (name, data) => write(name, JSON.stringify(data, null, 2) + '\n');
  const tags = [];
  for (const role of roles) {
    const row = images[role];
    row.tag = prefix + role;
    tags.push(row.tag);
    assert.equal(row.platform, platform);
    row.id = selectedImage(docker, row);
    const name = role + '.cdx.json';
    const sbom = readFileSync(join(inventory.path, name), 'utf8');
    assert(
      !/\/(Users|home)\/[\w.-]+\/|\/private\/(var\/folders|tmp)\//.test(sbom),
      'Review local image inventory paths',
    );
    write(name, sbom);
  }
  const tar = join(scratch, 'images.tar');
  docker(['image', 'save', '--platform', platform, '--output', tar, ...tags]);
  checkSavedArchive(tar, images);
  await pipeline(
    createReadStream(tar),
    createGzip({ level: 6 }),
    createWriteStream(join(dir, 'images.tar.gz'), { flags: 'wx', mode: 0o600 }),
  );
  for (const provider of ['sqlite', 'postgres'])
    save(provider + '.json', composeImages(images, provider));
  const files = {};
  for (const file of imageFiles) files[file] = await checksum(join(dir, file));
  save('images.json', { format: 'kivri-images-v1', version, platform, images, files });
  const digest = await checksum(join(dir, 'images.json'));
  await verifyImages(dir, digest, (tag) =>
    docker([
      'image',
      'inspect',
      '--platform',
      platform,
      '--format',
      '{{.Id}} {{.Os}}/{{.Architecture}}',
      tag,
    ]),
  );
  console.log('Verified image inventory', platform, digest);
}
