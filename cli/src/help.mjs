import { readFileSync } from 'node:fs';

const moduleUsage = `  kivri module build --entry-file screen.tsx --out screen.js [--project-dir .] [--shared pkg,pkg2]
  kivri module ls <app> <deployment>
  kivri module policy <app> <deployment> --runtime ID --policy @policy.json --revision 0
  kivri module status <app> <deployment> --runtime ID
  kivri module publish <app> <deployment> <module> --version X.Y.Z --runtime ID --policy @policy.json --file screen.js -k team.pem [--requires @dependencies.json] [--out artifact.json]
  kivri module upload <app> <deployment> --runtime ID --artifact @artifact.json [--policy @policy.json]
  kivri module plan <app> <deployment> --runtime ID --set '{"training":"1.0.0"}' --out lock.json
  kivri module plan <app> <deployment> --runtime ID --name training --label v4 --out rollback.json
  kivri module fetch <app> <deployment> --runtime ID --policy @policy.json --lock @lock.json --out artifacts
  kivri module release <app> <deployment> --runtime ID --policy @policy.json --lock @lock.json --input host -t 1.0.0 -k app.pem [--sources @paths.json] [--artifacts artifacts] [--out release.zip | --dry-run --preview]
  kivri module approve|reject <app> <deployment> <label> --runtime ID --team practice --revision 1`;

export const MODULE_HELP = `kivri module — independently versioned JS

Register owners once per deployment and runtime. A team signs its version.
The app signer checks the plan and signs the whole set. After each decision,
read the release revision again before the next owner or final review.

${moduleUsage}

  kivri ls <app> <deployment> --json
  kivri review <app> <deployment> <label> approve|reject --revision N

Use bundle for an existing signed runtime or split with the native module loader.
For offline signing, fetch artifacts first and supply --artifacts with --out.
`;

export const HELP = `Kivri — signed React Native updates

  kivri push Wallet 1.0.0          Build, sign and submit an update
  kivri push Wallet --dry-run      Check locally using the binary version
  kivri push Wallet -p ios         Choose a platform when both match

First use
  login --server URL --key-stdin          Save management credentials
  keygen Wallet-iOS                       Create a new app key outside the repo
  init --help                             Connect the native app and rebuild
  link Wallet -k /path/to/private.pem     Remember an existing key and project
  doctor                                  Check the current checkout

More commands
  ls, promote, rollback, patch, review, rollout, analytics
  project, app, deployment, settings, keys, audit, module release

  kivri push --help                Signing, previews and overrides
  kivri module --help              Independently versioned modules
  kivri help all                   Full command reference
  kivri --version [--json]
`;

const linkUsage = `  kivri link <project> [-p ios|android] [--project-dir .]
      [-k FILE | --kms-key-id ARN] [--entry-file FILE | --input DIR] [--rollout N] [--force]
  kivri link                       List local links without credentials
  kivri unlink <project> [-p ios|android]`;

const publishOptions = `  -p, --platform ios|android        Choose one platform
  -t, --target-binary-version RANGE  Match the installed binary
  --runtime ID                      Check the native runtime
  --input DIR | --entry-file FILE   Prepared bundle or Metro entry
  -k, --private-key-path FILE       Select a PEM for this run
  --kms-key-id ARN                  Select AWS KMS for this run
  --rollout 1..100                  Percentage of eligible installs (default 100)
  -m, --mandatory, -d, --description TEXT, --disabled, --audience JSON
  --sequence N, --ttl-hours 168, --allow-deployments Production,Canary
  --public-key PEM, --config-public-key PEM
  --expected-fingerprint SHA256, --expected-hash SHA256
  --out update.zip                  Export a ZIP and JSON sidecar without upload
  --dry-run [--offline | --preview [--devices @samples.json]] [--strict]
  --allow-kms-sign                  Allow a real KMS signature during a dry run
  --json                            Machine-readable result`;

export const PUSH_HELP = `kivri push <project> [version] [options]

  kivri link Wallet -p ios -k ~/.wallet-keys/codepush-private.pem
  kivri push Wallet --preview
  kivri push Wallet 1.0.0

Start in a trusted React Native checkout after init. The version is the installed
binary version. Omit it to use nowpush.config.json. The server assigns v1, v2, ...
An exact app name also works. A server project lookup requires app list access.
Use a link or the app name for scoped CI, offline checks and exports.
With push, --preview and --offline each imply --dry-run. Neither uploads a ZIP.

${linkUsage}

A link stores the checkout, target and optional signing reference in
~/.kivri/projects.json. Unlink leaves the key and checkout untouched.
Signing priority is explicit flags, environment, linked signer, then keygen <app>.

  --deployment NAME                 Check the deployment in the profile
  --project-dir DIR                 Choose the app checkout
  --dev, --bundle-name NAME         Metro options (signed bundles use standard names)
${publishOptions}
`;

const keyUsage = `  kivri keygen [<app> | --out DIR] [--bits 2048|3072|4096] [--force]
      Named keys live in ~/.kivri/keys/<app>/. Keep private PEMs off the server.
      Supply --public-key to init unless you generated a named pair on this machine.`;

const releaseHelp = `  kivri release <app> <deployment> [options]
  kivri release-react <app> <deployment> [options]

A matching profile supplies the platform, binary version, runtime and local signer.
Without a profile, pass -p and -t. Supply --runtime and a signer for signed OTA.
Omitting --runtime without a profile selects legacy CodePush compatibility.

  --project-dir DIR, --dev, --bundle-name NAME
${publishOptions}`;

export const ALL_HELP = `kivri — full command reference

${PUSH_HELP}

  kivri --version [--json]
  kivri login --server <url> --key-stdin  (or --key <token>)
  kivri whoami
  kivri doctor [app deployment] [-p ios|android] [--runtime id] [-t version]
      [--project-dir .] [--public-key PEM] [--config-public-key PEM] [--policy @policy.json] [-k PEM] [--strict] [--json]
  kivri fingerprint -p ios|android [--project-dir .] [--record] [--json]
      Pin a binary digest in CI with --expected-fingerprint SHA256 for fingerprint, doctor or release.
  kivri compare <app> <deployment> [--label v42] [--baseline v41] [--days 7]
  kivri init [<admin-dir> <app-dir>] [-p ios|android] [-t <version>] [--name Wallet]
      [--admin-dir <dir>] [--project-dir <dir>] [--port <admin>] [--device-port <devices>]
      [--dry-run | --check | --stop | --undo]
      Use Node 24 and @kivri/cli from npm or GitHub in a clean React Native npm app.
      Run --dry-run before installing a loopback console and signed Staging profiles.
      Rebuild in Release. --check verifies the connection. --stop preserves the installation.
      --undo restores unchanged app files and stops the server. Run npm install afterwards.
      Keep the local keys and database outside the app. Never ship this profile to users.
  kivri init <app> <deployment> -p ios|android -t <version> --runtime <id>
      --server <https-url> --deployment-key <key> [--public-key <PEM>]
      [--config-public-key <PEM>] [--previous-config-public-key <PEM>]
      [--module-contract X.Y.Z | --policy @policy.json [--previous-policy @previous.json]]
      [--delivery push,startup,foreground | --delivery none]
      [--sdk <tgz>] [--project-dir .] [--fingerprint] [--dry-run]
      Choose any subset of push, startup (2s wait) and foreground. The first opt-in needs a new runtime and binary.
      Keep the same runtime to change modes. Omit --delivery to keep its configuration.
  kivri keys [ls|create <name> --role admin|operator|approver|viewer|ci [--scope @scope.json] [--expires-at ISO]|rotate <id>|revoke <id>]
  kivri setting-review <app> <deployment> [--set true|false]
  kivri setting-history <app> <deployment> [key] [--status pending] [--before ID]
  kivri setting-history <app> <deployment> --id CHANGE_ID
  kivri setting-decide <app> <deployment> <id> approve|reject --revision N
  kivri setting-disable <app> <deployment> <key> --revision N
  kivri setting-restore <app> <deployment> <key> <id> [--side before|after] [--require-review] --revision N
  kivri audit [--limit 100] [--before <id>] [--after <id>] [--export events.ndjson [--resume]]
${moduleUsage}
  kivri protection <app> <deployment> [--set true|false]
  kivri review <app> <deployment> <label> approve|reject --revision N
  kivri rollout <app> <deployment> <label> --set '<json|@file|null>'
  kivri integrations <app> <deployment> [--set <json|@file>]
  kivri integrations <app> <deployment> test <channel>
  kivri deliveries <app> <deployment> [retry <id>]
  kivri rollout <app> <deployment> <label> confirm --revision N
  Use --revision N with patch or rollout --set to reject stale edits.

  kivri project ls [--days 1|7|30]
  kivri project add <name> [--set '[{"platform":"ios","name":"Wallet-iOS"}]']
  kivri project attach <project-id> <ios|android> <app-id> --revision N
  kivri project create-app <project-id> <ios|android> <app-name> --revision N
  kivri project detach <project-id> <app-id> --revision N
  kivri project rename <project-id> <name> --revision N
  kivri project rm <empty-project-id> --revision N

  kivri app add <name>
  kivri app ls
  kivri app rm <name>
  kivri app signing <name> [--public-key codepush-public.pem [--keep-previous] | --retire-previous | --remove]

  kivri deployment add <app> <name>
  kivri deployment ls <app>
  kivri deployment rm <app> <name>
  kivri deployment rotate-key <app> <name>

${keyUsage}

${releaseHelp}

  kivri promote <app> <source> <target> [--expected-hash SHA256] [--expected-label vN] [--rollout N] [--mandatory] [--description "..."]
  kivri rollback <app> <deployment> [--target vN] [--expected-hash SHA256]
      [-k <pem> | --kms-key-id ARN] [--project-dir .] [-p ios|android]
      [--sequence N] [--ttl-hours N] [--out proof.jwt] [--source-public-key prior.pem]
      For signed releases, use the app checkout to reuse its key. Verify the source hash first.
  kivri patch <app> <deployment> <label> [--disabled|--enabled] [--mandatory|--optional] [--rollout N]

  kivri upload <app> <deployment> <zip> [--info @package.json] [--expected-hash SHA256]
  kivri settings <app> <deployment> [<key> --set <json|@file> | <key> --remove] [--revision N] [--require-review]
  kivri settings <app> <deployment> [--stale | --due-soon]
  kivri experiment <app> <deployment> <key> [--json]
  kivri policy <app> <deployment> [--set <json|@file>]
  kivri analytics <app> <deployment> [--days 30]

  kivri ls <app> <deployment>
  kivri metrics <app> <deployment>

Use --json for machine-readable management responses.
Config is read from ~/.kivri.json or the CODEPUSH_SERVER_URL and CODEPUSH_ACCESS_KEY pair.
`;

export function helpFor(topic) {
  if (topic === 'module') return MODULE_HELP;
  if (['push', 'link', 'unlink'].includes(topic)) return PUSH_HELP;
  if (['release', 'release-react'].includes(topic)) return releaseHelp;
  if (topic === 'keygen') return keyUsage;
  if (!topic) return HELP;
  if (topic === 'all') return ALL_HELP;
  const lines = ALL_HELP.split(/\n(?=  kivri )/).filter(
    (line) =>
      line.startsWith('  kivri ' + topic + ' ') || line.startsWith('  kivri ' + topic + '\n'),
  );
  return lines.length ? lines.join('\n').trimEnd() : HELP;
}

export function version(args) {
  if (args.some((value) => value !== '--json')) {
    console.error('Use kivri --version [--json]');
    process.exitCode = 1;
    return;
  }
  const { name, version } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  console.log(args.includes('--json') ? JSON.stringify({ name, version }) : version);
}
