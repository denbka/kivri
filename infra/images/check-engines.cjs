// Fail the build when a platform-specific dependency is missing in scratch.
// Never let Prisma try to download a replacement at container startup.
const { execFileSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');

function engine(directory, prefix) {
  const found = readdirSync(directory).filter((name) => name.startsWith(prefix));
  if (found.length !== 1) throw new Error('Expected exactly one ' + prefix + ' engine');
  return join(directory, found[0]);
}

require(engine('/app/node_modules/.prisma/client', 'libquery_engine-'));
execFileSync(engine('/app/node_modules/@prisma/engines', 'schema-engine-'), ['--version']);
