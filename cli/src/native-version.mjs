// Deliberately recognize a small literal subset. Do not execute Gradle,
// Xcode phases or project tools just to suggest an OTA target.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';

const literal = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?$/;
export function exactVersion(text) {
  if (typeof text !== 'string' || text.length > 64 || !literal.test(text)) return;
  return text.split('.').length === 2 ? text + '.0' : text;
}

function source(root, file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 8 * 1024 * 1024) return;
  if (!realpathSync(file).startsWith(root + sep)) return;
  return readFileSync(file, 'utf8');
}

// Leave only simple string literals. Comments, shell scripts and sample
// strings must never be treated as assignments in the build file.
function settings(text) {
  const tokens = /\/\*|\/\/|["']/g;
  let code = '';
  let from = 0;
  let match;
  while ((match = tokens.exec(text))) {
    code += text.slice(from, match.index);
    const token = match[0];
    let end = tokens.lastIndex;
    if (token === '//') {
      end = text.indexOf('\n', end);
      if (end < 0) return code;
    } else if (token === '/*') {
      end = text.indexOf('*/', end);
      if (end < 0 || text.slice(tokens.lastIndex, end).includes('/*')) return '';
      end += 2;
      code += ' ';
    } else {
      if (text.startsWith(token.repeat(3), match.index)) return '';
      while (end < text.length && text[end] !== token) end += text[end] === '\\' ? 2 : 1;
      if (end >= text.length) return '';
      const value = text.slice(tokens.lastIndex, end++);
      if (/^(MARKETING_VERSION|INFOPLIST_FILE)(?:\[|$)/.test(value)) return '';
      code += /^[\w/ .-]+$/.test(value) ? '"' + value + '"' : '""';
    }
    from = tokens.lastIndex = end;
  }
  return code + text.slice(from);
}

function android(text) {
  if (
    /\b(?:productFlavors|versionNameSuffix|versionNameOverride|androidComponents|applicationVariants)\b/.test(
      text,
    )
  )
    return;
  const versions = [];
  for (const match of text.matchAll(/\bversionName\b/g)) {
    // A project property or a continued expression is not an app version.
    let before = match.index - 1;
    while (text[before] === ' ' || text[before] === '\t') before--;
    if (before >= 0 && !/[\n\r{};]/.test(text[before])) return;
    const rest = text.slice(match.index + match[0].length);
    const value = /^[ \t]*(?:=[ \t]*)?"([\d.]+)"[ \t]*(?=[};\r\n]|$)/.exec(rest);
    if (!value || /^\s*[+.?]/.test(rest.slice(value[0].length))) return;
    versions.push(value[1]);
  }
  return versions;
}

function ios(root, text) {
  // A single literal may belong to a test target while the application
  // obtains its version from an xcconfig. Never select by file order.
  const targets = text.match(/\bisa\s*=\s*PBXNativeTarget\s*;/g) ?? [];
  if (targets.length > 1 || /\bMARKETING_VERSION\s*\[/.test(text)) return;

  const versions = [];
  for (const match of text.matchAll(/\bMARKETING_VERSION\b/g)) {
    const rest = text.slice(match.index + match[0].length);
    const value = /^\s*=\s*(?:"([\d.]+)"|([\d.]+))\s*;/.exec(rest);
    if (!value) return;
    versions.push(value[1] ?? value[2]);
  }

  if (targets.length) {
    const release = text
      .split(/\bisa\s*=\s*/)
      .filter(
        (part) =>
          /^XCBuildConfiguration\s*;/.test(part) &&
          /\bname\s*=\s*(?:Release|"Release")\s*;/.test(part) &&
          /\bMARKETING_VERSION\s*=/.test(part),
      );
    if (!release.length) return;
    for (const part of release) {
      const file = /\bINFOPLIST_FILE\s*=\s*(?:"([^"]+)"|([\w./-]+))\s*;/.exec(part);
      if (!file) {
        if (
          /\bINFOPLIST_FILE\b/.test(part) ||
          !/\bGENERATE_INFOPLIST_FILE\s*=\s*YES\s*;/.test(part)
        )
          return;
        continue;
      }
      const path = file[1] ?? file[2];
      if (path.startsWith('/') || path.split('/').includes('..')) return;
      const plist = source(root, join(root, 'ios', path))?.replace(/<!--[\s\S]*?-->/g, '');
      const keys = plist?.match(/<key>\s*CFBundleShortVersionString\s*<\/key>/g);
      if (keys?.length !== 1) return;
      const value =
        /<key>\s*CFBundleShortVersionString\s*<\/key>\s*<string>([^<]+)<\/string>/.exec(
          plist,
        )?.[1];
      if (!value) return;
      if (!/^\$(?:\(MARKETING_VERSION\)|\{MARKETING_VERSION\})$/.test(value))
        versions.push(value);
    }
  }
  return versions;
}

export function nativeVersions(root, apple) {
  const base = join(root, 'ios');
  const files = apple
    ? readdirSync(base)
        .filter((name) => name.endsWith('.xcodeproj'))
        .map((name) => join(base, name, 'project.pbxproj'))
    : ['build.gradle', 'build.gradle.kts']
        .map((name) => join(root, 'android/app', name))
        .filter((file) => lstatSync(file, { throwIfNoEntry: false }));
  if (files.length !== 1) return new Set();
  const text = settings(source(root, files[0]) ?? '');
  const found = new Set(apple ? ios(root, text) : android(text));
  // Keep the distinction between two different declarations in a single
  // project. Only a sole literal may be normalized from 1.0 to 1.0.0.
  if (found.size !== 1) return found;
  const version = exactVersion([...found][0]);
  return new Set(version ? [version] : []);
}
