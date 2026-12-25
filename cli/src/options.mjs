import { CheckError } from './checks.mjs';

const SHORT = {
  t: 'target-binary-version',
  p: 'platform',
  d: 'description',
  m: 'mandatory',
  k: 'private-key-path',
};
// In deploy, -m is the update message and -d creates a disabled release.
// The older CodePush commands retain their original meanings for both flags.
const DEPLOY_SHORT = {
  ...SHORT,
  c: 'deployment',
  r: 'rollout',
  m: 'description',
  d: 'disabled',
  f: 'mandatory',
  i: 'interactive',
};
const DEPLOY_LONG = {
  channel: 'deployment',
  message: 'description',
  'force-update': 'mandatory',
  'target-app-version': 'target-binary-version',
};
const BUNDLE_SHORT = {
  p: 'platform',
  c: 'deployment',
  r: 'rollout',
  f: 'mandatory',
  m: 'description',
  y: 'yes',
};
const BUNDLE_LONG = {
  channel: 'deployment',
  'force-update': 'mandatory',
  message: 'description',
};
const BOOLEAN = new Set([
  'register',
  'yes',
  'plan',
  'interactive',
  'key-stdin',
  'resume',
  'require-review',
  'mandatory',
  'disabled',
  'enabled',
  'optional',
  'dev',
  'remove',
  'stale',
  'due-soon',
  'force',
  'keep-previous',
  'retire-previous',
  'dry-run',
  'upgrade',
  'allow-local-http',
  'preview',
  'offline',
  'strict',
  'allow-kms-sign',
  'record',
  'fingerprint',
  'changes',
  'data-compatible',
  'stop',
  'check',
  'undo',
]);

export function parseArgs(argv, command) {
  const shortNames =
    command === 'deploy' ? DEPLOY_SHORT : command === 'bundle' ? BUNDLE_SHORT : SHORT;
  const longNames = command === 'deploy' ? DEPLOY_LONG : command === 'bundle' ? BUNDLE_LONG : {};
  const positionals = [];
  const flags = Object.create(null);
  let duplicate;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    let name = null;
    let inlineValue;

    if (arg.startsWith('--')) {
      name = arg.slice(2);
      const eq = name.indexOf('=');
      if (eq !== -1) {
        inlineValue = name.slice(eq + 1);
        name = name.slice(0, eq);
      }
      if (Object.hasOwn(longNames, name)) name = longNames[name];
    } else if (arg.startsWith('-') && arg.length > 1) {
      const short = arg.slice(1);
      name = Object.hasOwn(shortNames, short) ? shortNames[short] : short;
    } else {
      positionals.push(arg);
      continue;
    }

    if (Object.hasOwn(flags, name)) duplicate = name;
    if (inlineValue !== undefined) {
      flags[name] = inlineValue;
      continue;
    }
    const next = argv[i + 1];
    if (BOOLEAN.has(name) && !['true', 'false', '1', '0'].includes(next)) {
      flags[name] = true;
    } else if (
      next === undefined ||
      (next.startsWith('-') && next.length > 1 && isNaN(Number(next)))
    ) {
      flags[name] = true;
    } else {
      flags[name] = next;
      i++;
    }
  }
  return { positionals, flags, duplicate };
}

const evidenceOptions = ['source-map', 'data-version', 'reads-data'];
const releaseOptions = [
  ...evidenceOptions,
  'platform',
  'target-binary-version',
  'runtime',
  'project-dir',
  'input',
  'entry-file',
  'bundle-name',
  'dev',
  'description',
  'mandatory',
  'disabled',
  'rollout',
  'audience',
  'private-key-path',
  'kms-key-id',
  'public-key',
  'config-public-key',
  'sequence',
  'ttl-hours',
  'allow-deployments',
  'expected-hash',
  'expected-fingerprint',
  'out',
  'dry-run',
  'offline',
  'preview',
  'devices',
  'strict',
  'allow-kms-sign',
];

// Reject ambiguous or unrelated arguments before a publish command can do any work.
const selection = ['platform', 'deployment', 'project-dir', 'app'];
const editBundle = [...selection, 'expected-revision', 'dry-run', 'yes'];
const commands = {
  'init (local)': [
    2,
    [
      'platform',
      'target-binary-version',
      'project-dir',
      'admin-dir',
      'name',
      'port',
      'device-port',
      'dry-run',
      'check',
      'stop',
      'undo',
    ],
  ],
  connect: [
    1,
    [
      'platform',
      'project-dir',
      'target-binary-version',
      'delivery',
      'dry-run',
      'allow-local-http',
      'register',
      'revision',
      'server',
      'device-server',
      'config-key-id',
    ],
  ],
  push: [2, [...releaseOptions, 'deployment']],
  deploy: [0, [...releaseOptions, 'deployment', 'app', 'plan', 'interactive']],
  status: [1, [...selection, 'days']],
  trace: [1, [...selection, 'source-map', 'line', 'column', 'offset', 'expected-hash']],
  baseline: [0, ['platform', 'project-dir', 'out', 'built-version']],
  check: [
    0,
    [
      'platform',
      'project-dir',
      'baseline',
      ...evidenceOptions,
      'change',
      'input',
      'commit',
      'allow-deployments',
      'rollout',
      'mandatory',
      'disabled',
      'description',
      'audience',
      'ttl-hours',
      'sequence',
    ],
  ],
  bundle: [2, selection],
  'bundle list': [1, [...selection, 'limit', 'search']],
  'bundle compare': [3, [...selection, 'days']],
  'bundle recovery': [2, [...selection, 'days', 'group', 'page', 'changes']],
  'bundle show': [2, selection],
  'bundle update': [2, [...editBundle, 'rollout', 'mandatory', 'description']],
  'bundle enable': [2, editBundle],
  'bundle disable': [2, editBundle],
  console: [0, ['project-dir', 'stop', 'check', 'upgrade', 'dry-run']],
  release: [2, releaseOptions],
  'release-react': [2, releaseOptions],
  'module release': [3, [...releaseOptions, 'artifacts', 'lock', 'policy', 'sources']],
  link: [
    1,
    [
      'platform',
      'project-dir',
      'private-key-path',
      'kms-key-id',
      'input',
      'entry-file',
      'rollout',
      'force',
    ],
  ],
  unlink: [1, ['platform']],
  keygen: [1, ['force', 'bits', 'out']],
  rollback: [
    2,
    [
      'target',
      'expected-hash',
      'expected-label',
      'interactive',
      'source-public-key',
      'data-compatible',
      'private-key-path',
      'kms-key-id',
      'sequence',
      'ttl-hours',
      'out',
      'platform',
      'project-dir',
    ],
  ],
  upload: [3, ['info', 'expected-hash', 'expected-export']],
};

const otherOptions = new Set([
  ...BOOLEAN,
  ...releaseOptions,
  'artifacts',
  'role',
  'scope',
  'status',
  'side',
  'policy',
  'lock',
  'artifact',
  'sources',
  'shared',
  'name',
  'version',
  'team',
  'file',
  'requires',
  'before',
  'id',
  'after',
  'export',
  'module-contract',
  'previous-config-public-key',
  'previous-policy',
  'expires-at',
  'limit',
  'revision',
  'deployment-key',
  'delivery',
  'sdk',
  'expected-label',
  'source-public-key',
  'server',
  'key',
  'bits',
  'target',
  'info',
  'set',
  'days',
  'label',
  'baseline',
]);
for (const name of [...evidenceOptions, 'data-compatible', 'changes']) otherOptions.delete(name);
otherOptions.delete('register');
otherOptions.delete('yes');
otherOptions.delete('stop');
otherOptions.delete('upgrade');
otherOptions.delete('check');
otherOptions.delete('undo');
otherOptions.delete('plan');
otherOptions.delete('interactive');

export function localInit(cmd, positionals, flags) {
  if (cmd !== 'init' || Object.hasOwn(flags, 'disabled')) return false;
  return (
    !positionals.length ||
    !['server', 'deployment-key', 'runtime', 'public-key', 'sdk'].some((key) =>
      Object.hasOwn(flags, key),
    )
  );
}

export function validateArgs(cmd, { positionals, flags, duplicate }) {
  let name = cmd;
  if (localInit(cmd, positionals, flags)) name = 'init (local)';
  if (cmd === 'module' && positionals[0] === 'release') name = 'module release';
  if (cmd === 'bundle' && Object.hasOwn(commands, 'bundle ' + positionals[0]))
    name = 'bundle ' + positionals[0];
  const [limit, allowed] = commands[name] ?? [];
  if (allowed && positionals.length > limit)
    throw new CheckError('Unexpected argument. See kivri ' + name + ' --help.');
  if (allowed && duplicate) throw new CheckError('Specify --' + duplicate + ' only once.');

  for (const [option, value] of Object.entries(flags)) {
    if (allowed && !allowed.includes(option))
      throw new CheckError(
        'Unexpected option --' + option + ' for ' + cmd + '. See kivri ' + name + ' --help.',
      );
    if (!allowed && !otherOptions.has(option)) throw new CheckError('Unknown option --' + option);
    if (!BOOLEAN.has(option)) {
      if (value === true || value === '') throw new CheckError('Missing value for --' + option);
      continue;
    }
    if (![true, 'true', 'false', '1', '0'].includes(value))
      throw new CheckError('Invalid boolean --' + option);
    flags[option] = value === true || value === 'true' || value === '1';
    if (
      ['deploy', 'console', 'bundle', 'connect'].includes(cmd) &&
      !flags[option] &&
      [
        'dry-run',
        'plan',
        'interactive',
        'offline',
        'preview',
        'stop',
        'check',
        'upgrade',
        'yes',
      ].includes(option)
    )
      throw new CheckError('Omit --' + option + ' instead of setting it to false.');
  }
  if (allowed && flags.input && (flags['entry-file'] || flags.dev))
    throw new CheckError(
      'Choose a prepared --input or a Metro build with --entry-file or --dev.',
    );
}
