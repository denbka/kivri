import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';
import { check, CheckError } from './checks.mjs';
import { sha256Hex } from './hash.mjs';

function basicMap(map) {
  return (
    map?.version === 3 &&
    Array.isArray(map.sources) &&
    map.sources.every((s) => typeof s === 'string') &&
    Array.isArray(map.names) &&
    typeof map.mappings === 'string' &&
    !map.sections
  );
}

function indexedMap(map) {
  if (map?.version !== 3 || !Array.isArray(map.sections) || !map.sections.length) return false;
  let previous;
  for (const section of map.sections) {
    const { line, column } = section?.offset ?? {};
    if (
      !Number.isSafeInteger(line) ||
      line < 0 ||
      !Number.isSafeInteger(column) ||
      column < 0 ||
      section.url !== undefined ||
      !basicMap(section.map) ||
      (previous &&
        (line < previous.line || (line === previous.line && column <= previous.column)))
    )
      return false;
    previous = section.offset;
  }
  return true;
}

export function readSourceMap(file, input, expected) {
  try {
    const stat = lstatSync(file);
    check(
      stat.isFile() && stat.nlink === 1 && stat.size <= 128 * 1024 * 1024,
      'Use a private source map file up to 128 MiB without links.',
    );
    if (input)
      check(
        !realpathSync(file).startsWith(realpathSync(input) + sep),
        'Store the private source map outside the prepared bundle directory.',
      );
    const bytes = readFileSync(file);
    const digest = sha256Hex(bytes);
    check(
      expected === undefined || digest === expected,
      'Source map differs from the signed release. Restore its original private map.',
    );
    const map = JSON.parse(bytes.toString('utf8'));
    check(
      (basicMap(map) && map.mappings.length) || indexedMap(map),
      'Use a version 3 map for the final JS bundle or the composed Hermes map.',
    );
    return { digest, map };
  } catch (error) {
    if (error instanceof CheckError) throw error;
    throw new CheckError('Cannot read the private source map. Check the file and JSON format.');
  }
}

// A release may declare its persistent storage format. Only an explicit
// interval can authorize reading formats other than the one it writes.
export function releaseMetadata(flags) {
  const result = {};
  if (flags['source-map']) {
    check(
      flags.input,
      'Provide --input with the final bundle and --source-map from the same build.',
    );
    result.sourceMapHash = readSourceMap(flags['source-map'], flags.input).digest;
  }
  const version = flags['data-version'];
  const reads = flags['reads-data'];
  if (version === undefined && reads === undefined) return result;
  check(
    /^(?:0|[1-9]\d{0,8})$/.test(version),
    'Use a nonnegative integer --data-version up to 9 digits.',
  );
  const range = /^(0|[1-9]\d{0,8})\.\.(0|[1-9]\d{0,8})$/.exec(reads ?? version + '..' + version);
  const write = Number(version);
  check(
    range && +range[1] <= write && write <= +range[2],
    'Use --reads-data MIN..MAX including the written --data-version.',
  );
  result.data = { write, min: +range[1], max: +range[2] };
  return result;
}
