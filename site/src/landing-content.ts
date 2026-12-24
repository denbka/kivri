import type { Language } from './i18n/languages';

// Pair each illustration with its guide so all locales have the same order and links.
export const features = [
  ['rollout', 'rollout/#read-the-stages', 'M3 19h5v-5h5V9h5V4h3M3 9l5-5m-5 0h5v5'],
  ['regression', 'regression/', 'M8 3h8l5 5v8l-5 5H8l-5-5V8zM10 9v6m4-6v6'],
  ['recovery', 'admin/#recovery-after-a-failure', 'M3 10a9 9 0 1 1 1.5 7M3 4v6h6M12 7v5l3 2'],
  [
    'blocks',
    'sdk/#hermes-and-cold-starts',
    'M3 3h7v7H3zM3 14h7v7H3zM14 14h7v7h-7zM14 6.5h7M17.5 3v7',
  ],
  [
    'signature',
    'signed-ota/#release-and-rollback',
    'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8.5 11.5l2.5 2.5 5-5',
  ],
  ['runtime', 'fingerprint/', 'M7 3H3v4m14-4h4v4M3 17v4h4m10 0h4v-4M7 12l3 3 7-7'],
  [
    'modules',
    'modules/#try-a-selective-rollback',
    'M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
  ],
  ['flags', 'flags/', 'M5 22V4c6-5 9 5 15 0v10c-6 5-9-5-15 0'],
  [
    'experiments',
    'flags/#compare-results',
    'M9 3h6m-5 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 14h10',
  ],
  [
    'config',
    'settings-review/#refresh-on-active-devices',
    'M3 7h3m5 0h10M3 17h10m5 0h3M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0m7 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0',
  ],
  [
    'review',
    'rollout/#ship-a-canary',
    'M5 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0M2 20a7 5 0 0 1 14 0m0-10 2 2 4-5',
  ],
  [
    'architecture',
    'sdk/#react-native-new-architecture',
    'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2zM10 18h4M10 5h4',
  ],
] as const;

export const examples = [
  {
    key: 'demo',
    guide: 'signed-ota/#run-the-local-demo',
    lines: ['npm ci --ignore-scripts', 'npm ci --ignore-scripts --prefix sdk', 'npm run demo'],
  },
  {
    key: 'app',
    guide: 'sdk/#first-bundle-from-console',
    lines: [
      'npm ci --ignore-scripts',
      'npm ci --ignore-scripts --prefix sdk',
      'npm ci --ignore-scripts --prefix example',
      'npm run demo:project',
    ],
  },
  {
    key: 'sdk',
    guide: 'sdk/#connect-react-18',
    lines: [
      'const updates = useOTA(client, healthy)',
      'const cart = useFeatureFlag(',
      "  client, 'newCart', false",
      ')',
    ],
  },
  {
    key: 'release',
    guide: 'cli/#deploy-from-the-app',
    lines: [
      'kivri deploy --plan',
      'kivri bundle list -p ios --search checkout',
      'kivri deploy -p ios -c Staging -r 5 --preview',
    ],
  },
] as const;

// Decimal units, rounded only for display. See the iOS measurement in sdk.md.
export const bundleSize = 1468892;
export const delta = 6035;
export function size(lang: Language, bytes: number, unit: 'megabyte' | 'kilobyte') {
  const mb = unit === 'megabyte';
  const precision = mb ? 2 : 1;
  const amount = new Intl.NumberFormat(lang, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  }).format(bytes / (mb ? 1_000_000 : 1000));
  const units = lang === 'ru' ? ['МБ', 'КБ'] : ['MB', 'kB'];
  return amount + ' ' + units[mb ? 0 : 1];
}
