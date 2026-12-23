const paths = {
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
      strokeWidth="1.8"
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
      <span aria-hidden="true" />
      <div>
        Kivri<small>Console</small>
      </div>
    </div>
  );
}
