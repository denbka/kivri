const paths = {
  ascend: 'M12 20V4m-6 6 6-6 6 6',
  descend: 'M12 4v16m-6-6 6 6 6-6',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2 M9 4v16',
  moon: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
  sun: 'M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  table: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2 M3 9h18M10 9v11',
  sort: 'M8 20V4m-4 4 4-4 4 4 M16 4v16m-4-4 4 4 4-4',
  phone: 'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2M11 18h2',
  download: 'M4 16v4h16v-4 M12 3v12 M7 10l5 5 5-5',
  warning: 'M10 5q2-4 4 0l8 14q.4 2-2 2H4q-2.4 0-2-2z M12 10v4m0 3v.1',
  database: 'M4 6a8 3 0 0 1 16 0 8 3 0 0 1-16 0 M4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  ios: 'M12 6c1-3 2-3.5 4-4-.2 2-1.6 3.5-4 4 M12 8c-3-1.7-6-1.4-7.5 1-2.6 4.5 1.4 12 4.3 12 1.3 0 2.2-.8 3.6-.8 1.5 0 2.1.8 3.4.8 1.8 0 3.3-2.4 4-4.4-3.5-1.7-4.2-6-.7-8-2.5-2.7-4.8-1.5-7.1-.6',
  android: 'M2 17a10 10 0 0 1 20 0z M7 8 4 3 M17 8l3-5 M7.5 13h.1 M16.4 13h.1',
  team: 'M5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0 M2 20a6.5 6.5 0 0 1 13 0 M16 5a3 3 0 0 1 0 6 M17 14q5 1 5 6',
  releases: 'M3 7l9-5 9 5-9 5z M3 7v10l9 5 9-5V7 M12 12v10 M7.5 4.5l9 5',
  modules: 'M3 12l9-5 9 5-9 5z M3 17l9 5 9-5 M3 7l9-5 9 5',
  flags: 'M5 21V4q4-3 8 0t7 0v10q-3 3-7 0t-8 0',
  analytics: 'M4 20V11 M10 20V4 M16 20v-6 M22 20V8',
  integrations: 'M5 7h14v4a7 7 0 0 1-14 0z M8 3v4 M16 3v4 M12 18v4',
  safety: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 11l3 3 5-5',
  overview: 'M3 11l9-8 9 8v10h-6v-7H9v7H3z',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  projects: 'M3 5h7l2 3h9v12H3z M3 11h18',
  language:
    'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M2 12h20M12 2c-5.3 5.3-5.3 14.7 0 20M12 2c5.3 5.3 5.3 14.7 0 20',
  app: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  key: 'M10 14a6 6 0 1 1 2 2l-5 5H3v-4h3v-3z M16 8h.1',
  audit: 'M4 4h16v16H4z M8 8h8 M8 12h8 M8 16h4',
  docs: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  logout: 'M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5',
  shield: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 11l3 3 5-5',
  upload: 'M4 16v4h16v-4 M12 16V3 M6 9l6-6 6 6',
  plus: 'M12 4v16 M4 12h16',
  refresh: 'M20 5v6h-6 M20 11a8 8 0 1 0-1 6',
  rollback: 'M4 11h10a6 6 0 0 1 0 12h-2 M10 5l-6 6 6 6',
  menu: 'M3 6h18 M3 12h18 M3 18h18',
  close: 'M5 5l14 14 M5 19 19 5',
  pause: 'M8 5v14M16 5v14',
  forward: 'M6 18 18 6 M6 6h12v12',
  caret: 'M9 5l7 7-7 7',
  back: 'M20 12H4 M10 6l-6 6 6 6',
  history: 'M4 10a8.5 8.5 0 1 1 0 5 M4 4v6h6 M12 7v5l4 2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  tune: 'M3 7h3m5 0h10 M3 17h10m5 0h3 M6 4h5v6H6z M13 14h5v6h-5z',
  down: 'M5 9l7 7 7-7',
  copy: 'M9 9h12v12H9z M15 5V3H3v12h2',
  check: 'M3 12l6 6L21 6',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3',
  time: 'M12 3a9 9 0 1 0 .01 0M12 7v5l3 2',
};

export function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="wordmark">
      <span aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
          <path d="M3 2h4v7l6-7h5l-7 8 7 8h-5l-6-7v7H3z" />
        </svg>
      </span>
      <div>
        Kivri<small>Console</small>
      </div>
    </div>
  );
}
