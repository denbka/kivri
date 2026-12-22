import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inventories } from './dependency-projects.mjs';

const dir = 'artifacts/sbom';
mkdirSync(dir, { recursive: true });

// npm expands the sample's file dependency to an absolute build-machine path.
// Check the target before restoring the portable reference from package.json.
function sampleSource(report) {
  const sdk = report.components.find((item) => item.name === '@kivri/react-native-sdk');
  if (!sdk) throw new Error('Sample inventory is missing the SDK');
  for (const ref of sdk.externalReferences ?? []) {
    if (ref.type !== 'distribution' || ref.url === 'file:../sdk') continue;
    if (
      !ref.url.startsWith('file:/') ||
      realpathSync(fileURLToPath(ref.url)) !== realpathSync('sdk')
    )
      throw new Error('Unexpected SDK source in the sample inventory');
    ref.url = 'file:../sdk';
  }
}

for (const [project, name] of Object.entries(inventories)) {
  const manifest = execFileSync(
    process.execPath,
    [process.env.npm_execpath, 'sbom', '--package-lock-only', '--sbom-format=cyclonedx'],
    { cwd: project, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
  );

  const report = JSON.parse(manifest);
  if (report.bomFormat !== 'CycloneDX' || !report.components?.length)
    throw new Error('Empty inventory for ' + name);
  if (project === 'example') sampleSource(report);
  writeFileSync(dir + '/' + name + '.cdx.json', JSON.stringify(report, null, 2) + '\n');
  console.log(name, report.components.length, 'components');
}
