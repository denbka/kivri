import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Gradle 9.4.1. Check both upstream SHA-256 values at
// https://gradle.org/release-checksums/ before changing the wrapper or distribution.
// The launchers match the pinned RN plugin apart from a Windows license header.
const approved = {
  'gradle/wrapper/gradle-wrapper.jar':
    '55243ef57851f12b070ad14f7f5bb8302daceeebc5bce5ece5fa6edb23e1145c',
  'gradle/wrapper/gradle-wrapper.properties':
    '519280ee807cb83ee0f7be30bb3aa51b71d0e14905cb3ecc285a4243b2ce4ac8',
  gradlew: 'aed171fb114f82e6eaea4970a245a200e0582a7dcc8ec0891ca41b6e4a62b754',
  'gradlew.bat': '753400fb02ea31346d7f89b0b1de6659850fc008d68cdb49e1c783fe70013dd6',
};

export function checkGradle(directory) {
  for (const [name, expected] of Object.entries(approved)) {
    const bytes = readFileSync(join(directory, name));
    const input = name.endsWith('.jar') ? bytes : bytes.toString('utf8').replace(/\r\n/g, '\n');
    if (createHash('sha256').update(input).digest('hex') !== expected)
      throw new Error('Review Gradle wrapper file ' + name);
  }
}
