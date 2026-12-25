import { cpSync, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { CheckError } from './checks.mjs';
import { packageHashOfDir, releaseBudget } from './hash.mjs';
import { archiveInput } from './preflight.mjs';

export const BUNDLE_NAME = { ios: 'main.jsbundle', android: 'index.android.bundle' };

// Metro puts dependency images under assets/node_modules on iOS. Never copy a
// dependency tree or arbitrary sources from that subtree into a signed archive.
export function copyBundleInput(dir, staging, signingPath) {
  const count = releaseBudget();
  cpSync(dir, staging, {
    recursive: true,

    filter(path) {
      const file = lstatSync(path);
      count(path, file);
      const [assets, modules] = relative(dir, path).split(sep);
      const metro = assets === 'assets' && modules === 'node_modules';
      const name = basename(path);
      if (
        realpathSync(path) === signingPath ||
        (!metro && /^node_modules$/i.test(name)) ||
        (metro &&
          file.isFile() &&
          !/\.(?:png|jpe?g|gif|webp|svg|bmp|avif|heic|ttf|otf|woff2?)$/i.test(name))
      )
        throw new CheckError(
          'Refusing to package sensitive or linked files. Use a clean bundle directory.',
        );
      return true;
    },
  });
}

export function reviewPackage(input, platform, audience) {
  const work = mkdtempSync(join(tmpdir(), 'kivri-check-'));
  try {
    copyBundleInput(resolve(input), join(work, 'CodePush'));
    const localHash = packageHashOfDir(work, { forRelease: true });
    const { stats } = archiveInput({
      root: work,
      bundleName: BUNDLE_NAME[platform],
      localHash,
      audience,
    });
    return { packageHash: localHash, files: stats.files, expandedBytes: stats.expandedBytes };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
