import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Local v0.3.0 commit. No checkout, fetch, replacement refs or owner data.
const base = '3943aff35b81dafa4bbbe004534a1a9852fab202';

export function previousBuild(repository, context, scratch, inputs) {
  const dir = join(scratch, 'previous');
  mkdirSync(dir);
  const env = { PATH: process.env.PATH, GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_NOSYSTEM: '1' };
  const input = execFileSync(
    'git',
    ['--no-replace-objects', '-C', repository, 'archive', '--format=tar', base, '--', ...inputs],
    { env, maxBuffer: 32 * 1024 * 1024 },
  );
  execFileSync('tar', ['-xf', '-'], { cwd: dir, env, input });
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version, '0.3.0');
  // The return drill is only valid for an unchanged schema and Compose layout.
  for (const name of [
    'server/prisma/schema.prisma',
    'docker-compose.yml',
    'docker-compose.postgres.yml',
    'docker-compose.restricted.yml',
  ])
    assert(
      readFileSync(join(dir, name)).equals(readFileSync(join(context, name))),
      'Review upgrade compatibility for ' + name,
    );
  const build = { context: dir };
  writeFileSync(
    join(context, 'previous.json'),
    JSON.stringify({
      services: { codepush: { build }, backup: { build } },
    }),
  );
}
