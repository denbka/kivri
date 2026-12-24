import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { checkTestCatalog } from '../../scripts/check-test-catalog.mjs';
import { checkDiscovery } from './check-discovery.mjs';
import { checkSearch } from './check-search.mjs';
import { checkSiteLicenses } from '../../scripts/check-licenses.mjs';
import assert from 'node:assert/strict';

// E2E DOC-22
// Exercise Astro's actual SVG optimizer while the site pins a newer selector
// engine. Keep the two paths distinct so a selector matching both fails.
function checkSvgSelectors() {
  const local = createRequire(import.meta.url);
  const { optimize } = createRequire(local.resolve('astro'))('svgo');
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 42 17">
    <style>g.mark > path:first-child {fill:#087268} path.stroke {stroke:#f88030}</style>
    <g class="mark"><path d="M1 0h8v9z"/><path class="stroke" d="M12 0l3 5z"/></g>
  </svg>`;
  const paths = optimize(icon).data.match(/<path\b[^>]+>/g);
  assert.equal(paths?.length, 2);
  assert.match(paths[0], /#087268/);
  assert.doesNotMatch(paths[0], /#f88030/);
  assert.match(paths[1], /#f88030/);
  assert.doesNotMatch(paths[1], /#087268/);
}

checkSvgSelectors();

for (const root of ['site/dist', 'site/dist-docs']) {
  const standalone = root.endsWith('-docs');
  const pages = readdirSync(root, { recursive: true }).filter((file) =>
    file.endsWith('index.html'),
  );
  assert.equal(pages.includes('demo/index.html'), !standalone);
  const api = JSON.parse(readFileSync(join(root, 'openapi.json'), 'utf8'));
  assert(
    api.paths['/management/apps/{app}/deployments/{deployment}/release/{label}/review'].post,
  );
  const dep = '/management/apps/{app}/deployments/{deployment}';
  const dashboard = api.paths['/management/projects'].get;
  assert.deepEqual(dashboard.parameters.find((p) => p.name === 'days').schema.enum, [1, 7, 30]);
  const deployment = api.components.schemas.ProjectApp.properties.deployments.items.properties;
  assert.equal(deployment.series.maxItems, 31);
  assert(deployment.pendingSettings && deployment.pendingReleases.items.properties.revision);
  const setup = api.paths['/management/projects/{projectId}/signing'].post;
  assert.equal(setup.requestBody.content['application/json'].schema.properties.keys.maxItems, 2);
  assert.deepEqual(setup.responses['2XX'].content['application/json'].schema.required, [
    'registered',
  ]);
  assert(
    api.paths['/management/me'].get.responses['2XX'].content['application/json'].schema.properties
      .deviceServer,
  );
  assert(api.paths['/management/projects/{projectId}/platforms'].post);
  assert(api.paths['/management/projects/{projectId}/platforms/{appId}'].delete);
  assert(api.paths[dep + '/preview'].post);
  assert(api.paths[dep + '/comparison'].get);
  const recovery = api.paths[dep + '/recovery'].get;
  assert(recovery.parameters.find((p) => p.name === 'label').required);
  assert.equal(
    recovery.responses['2XX'].content['application/json'].schema.$ref,
    '#/components/schemas/Recovery',
  );
  assert.equal(api.components.schemas.Recovery.properties.rows.maxItems, 20);
  // E2E HBC-05
  assert.equal(api.components.schemas.BundleFile.properties.patchHashes.maxItems, 4);
  assert.equal(api.components.schemas.BundleFile.properties.sizes.items.maximum, 131072);
  assert.equal(
    api.paths['/device/resolve'].post.responses['2XX'].content['application/json'].schema.$ref,
    '#/components/schemas/ResolveResult',
  );
  assert.equal(
    api.paths['/device/chunks/{hash}'].get.responses['2XX'].content['application/octet-stream']
      .schema.format,
    'binary',
  );
  assert.match(
    api.paths[dep + '/release'].post.requestBody.content['multipart/form-data'].schema.properties
      .packageInfo.description,
    /bsdiff/,
  );
  assert(api.paths[dep + '/settings/{key}/experiment'].get);
  const track = dep + '/modules/{runtime}';
  assert(api.paths[track + '/plan'].post);
  assert(api.paths[track + '/review/{label}'].post);
  const artifact =
    api.paths[track + '/artifacts/{name}'].post.requestBody.content['multipart/form-data'].schema;
  assert.deepEqual(artifact.required, ['proof']);
  assert.equal(artifact.properties.file.format, 'binary');
  assert(api.paths[dep + '/setting-changes/{change}'].get);
  assert(api.paths[dep + '/setting-changes/{change}/review'].post);
  assert(api.paths[dep + '/settings/{key}/restore/{change}'].post);
  assert(api.paths[dep + '/settings/{key}/disable'].post);
  for (const [, name] of JSON.stringify(api).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g))
    assert(Object.hasOwn(api.components.schemas, name), 'Missing schema ' + name);
  const eventExamples =
    api.paths['/device/events'].post.requestBody.content['application/json'].examples;
  assert.equal(eventExamples.moduleError.value.version, '1.0.0');
  assert.equal(eventExamples.conversion.value.goal, 'finish');
  assert.equal(eventExamples.exposure.value.type, 'exposure');
  assert.equal(eventExamples.exhausted.value.delivery, 'exhausted');
  assert.equal(eventExamples.waiting.value.delivery, 'waiting');
  assert(
    api.paths[dep + '/release/{label}'].patch.requestBody.content['application/json'].example
      .automation.regression,
  );
  assert(api.paths['/auth/oidc'].get);
  assert.equal(api.info.version, JSON.parse(readFileSync('server/package.json', 'utf8')).version);
  assert.equal(
    api.info.license.name,
    JSON.parse(readFileSync('server/package.json', 'utf8')).license,
  );
  checkSiteLicenses(root);
  checkSearch(root);
  for (const name of [...pages, '404.html']) {
    const html = readFileSync(join(root, name), 'utf8');
    assert.doesNotMatch(html, /data-support-offer|#implementation/, name);
    for (const [, path, anchor] of html.matchAll(/href="(\/[^"#?]*)(?:#([^"]+))?"/g)) {
      const target = join(root, path, path.endsWith('/') ? 'index.html' : '');
      assert(existsSync(target), name + ' missing ' + path);
      if (anchor)
        assert(
          readFileSync(target, 'utf8').includes('id="' + decodeURIComponent(anchor) + '"'),
          name + ' missing ' + path + '#' + anchor,
        );
      if (standalone) assert(!path.startsWith('/docs/'), name + ' still points to nested docs');
    }
  }
  for (const name of [
    '',
    'ai/',
    'licensing/',
    'projects/',
    'preview/',
    'comparison/',
    'identity/',
    'doctor/',
    'regression/',
    'flags/',
    'fingerprint/',
    'production/',
    'sdk/',
    'signed-ota/',
    'modules/',
    'module-release/',
    'settings-review/',
    'storage/',
    'access/',
    'explorer/',
    'operations/',
    'rollout/',
  ]) {
    assert(
      pages.includes((standalone ? '' : 'docs/') + name + 'index.html'),
      root + ' missing ' + name,
    );
  }
  console.log(root, pages.length, 'pages checked');
}

checkDiscovery();

const { automated, manual } = checkTestCatalog();
console.log(automated, 'automated cases and', manual, 'release checks documented');
