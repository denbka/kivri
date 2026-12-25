import { SourceMap } from 'node:module';
import { basename } from 'node:path';
import semver from 'semver';
import { depPath, terminalLine } from './arguments.mjs';
import { check, CheckError, publicKey, releaseLabel } from './checks.mjs';
import { checkout, onePlatform, targetFor } from './checkout.mjs';
import { api, resolveAuth } from './config.mjs';
import { checkLink, withProjectAuth } from './links.mjs';
import { verifyReleaseProof } from './preflight.mjs';
import { readSourceMap } from './release-metadata.mjs';

function verifyHistory(row, profile, platform) {
  for (const pem of [profile.publicKey, ...(profile.publicKeys ?? [])]) {
    try {
      const scope = verifyReleaseProof(row.proof, publicKey(pem), row.packageHash);
      if (
        scope?.app === profile.app &&
        scope.platform === platform &&
        Array.isArray(scope.deployments) &&
        scope.deployments.includes(profile.deployment) &&
        scope.runtime === profile.runtime &&
        scope.runtime === row.runtime &&
        scope.sequence === row.sequence &&
        Number.isSafeInteger(scope.sequence) &&
        scope.appVersion === row.appVersion &&
        semver.satisfies(profile.appVersion, scope.appVersion, { includePrerelease: true })
      )
        return scope;
    } catch {
      // A retained public pin can verify historical releases during rotation.
    }
  }
  throw new CheckError(
    'Cannot verify this release against the selected binary, channel and trusted public keys.',
  );
}

function coordinates(flags) {
  const offset = flags.offset;
  if (offset !== undefined) {
    check(
      !flags.line && !flags.column && /^(?:0|[1-9]\d{0,8})$/.test(offset),
      'Use a zero-based Hermes --offset without --line or --column.',
    );
    return [0, Number(offset)];
  }
  check(
    [flags.line, flags.column].every((x) => /^[1-9]\d{0,8}$/.test(x)),
    'Supply a one-based --line and --column, or a zero-based Hermes --offset.',
  );
  return [Number(flags.line) - 1, Number(flags.column) - 1];
}

export function sourceLocation(flags, expected) {
  check(
    typeof expected === 'string' && /^[a-f0-9]{64}$/.test(expected),
    'No signed source map for this release. Check the private build record.',
  );
  const [line, column] = coordinates(flags);
  const { map } = readSourceMap(flags['source-map'], undefined, expected);
  try {
    const entry = new SourceMap(map).findEntry(line, column);
    const { generatedLine, originalSource, originalLine, originalColumn } = entry;
    check(
      generatedLine === line &&
        originalSource &&
        Number.isSafeInteger(originalLine) &&
        originalLine >= 0 &&
        Number.isSafeInteger(originalColumn) &&
        originalColumn >= 0,
      'The selected position has no source mapping.',
    );
    // Never open a referenced URL, reveal checkout paths or return source text.
    const file = basename(originalSource.split(/[?#]/)[0].replaceAll('\\', '/'));
    check(
      /^[\w@+.-]{1,160}$/.test(file) && file !== '..' && file !== '.',
      'The source filename cannot be displayed safely.',
    );
    return { file, line: originalLine + 1, column: originalColumn + 1 };
  } catch (error) {
    if (error instanceof CheckError) throw error;
    throw new CheckError('Cannot resolve this frame. Check the final map and position.');
  }
}

export async function trace([label], flags) {
  check(releaseLabel.test(label), 'Choose one release, for example kivri trace v2 -p ios.');
  const mapped = flags['source-map'];
  check(
    mapped || !(flags.offset || flags.line || flags.column),
    'Frame positions require --source-map.',
  );
  if (mapped) coordinates(flags);
  const project = checkout(flags);
  const platform = onePlatform(project);
  const { saved, profile } = targetFor(project, flags, platform);
  const row = await withProjectAuth(saved, {}, async () => {
    if (saved) checkLink(saved, profile, {});
    const server = resolveAuth().server;
    const history = await api(depPath(profile.app, profile.deployment) + '/history', {
      expectedServer: server,
    });
    return history.find((r) => r.label === label);
  });
  check(
    row?.signed &&
      /^[a-f0-9]{64}$/.test(row.packageHash) &&
      Number.isSafeInteger(row.revision) &&
      row.revision > 0,
    'Choose a signed label from this deployment.',
  );
  check(
    !flags['expected-hash'] || flags['expected-hash'] === row.packageHash,
    'The crash report refers to a different package hash.',
  );
  const scope = verifyHistory(row, profile, platform);
  const location = mapped ? sourceLocation(flags, scope.sourceMapHash) : undefined;
  const tags = {
    'kivri.label': label,
    'kivri.package': row.packageHash,
    'kivri.sequence': String(scope.sequence),
    'kivri.platform': platform,
    'kivri.runtime': profile.runtime,
    'kivri.binary': profile.appVersion,
  };
  const result = {
    ok: true,
    label,
    revision: row.revision,
    packageHash: row.packageHash,
    tags,
    location,
    hasSourceMap: !!scope.sourceMapHash,
    review: /^[a-f0-9]{64}$/.test(scope.review) ? scope.review : undefined,
  };
  console.log(
    terminalLine(
      [label, 'revision ' + row.revision, platform, profile.runtime, profile.appVersion].join(
        ' · ',
      ),
    ),
  );
  console.log('Package ' + row.packageHash);
  if (location) console.log([location.file, location.line, location.column].join(':'));
  else if (result.hasSourceMap)
    console.log('Use --source-map FILE with --line N --column N or --offset N.');
  else console.log('No signed map. Check the private build record.');
  return result;
}
