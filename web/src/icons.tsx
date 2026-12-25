/** Line icons on a 24 by 24 grid, one path each. */
const PATHS = {
  home: 'M4 11 12 4l8 7v9h-5.5v-6h-5v6H4z',
  bars: 'M5 20v-7M12 20V4M19 20V9',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.8 2H4.2zM10 21h4',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 21 21',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9S9 6 12 3z',
  escalate: 'M5 19 19 5M9 5h10v10',
  down: 'm6 9.5 6 6 6-6',
  copy: 'M9 9h11v11H9zM5.5 15H4V4h11v1.5',
  box: 'm12 3 8.5 4.5v9L12 21l-8.5-4.5v-9zM3.5 7.5 12 12l8.5-4.5M12 12v9',
  person: 'M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c.5-4 3.5-6 7.5-6s7 2 7.5 6z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M4 4l16 16M9.5 6c.8-.3 1.6-.5 2.5-.5 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.7M6 8a17 17 0 0 0-3.5 4s3.5 6.5 9.5 6.5c1.3 0 2.5-.3 3.5-.8M10 10a3 3 0 0 0 4 4',
  pin: 'M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.5v.1',
  list: 'M10 6h11M10 12h11M10 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  bolt: 'M13 3 5 13.5h6L10.5 21 19 10h-6z',
  calendar: 'M4 6h16v14.5H4zM4 10.5h16M8.5 3v4.5M15.5 3v4.5M9 15.5l2 2 4-3.5',
  pencil: 'M4 20l1-4.5L16.5 4 20 7.5 8.5 19zM14 6.5l3.5 3.5',
  card: 'M3 5.5h18v13H3zM3 10h18M6.5 15h4',
  back: 'M8.5 5 4 9.5 8.5 14M4 9.5h11a5 5 0 0 1 0 10H9',
  note: 'M5 3h10l4 4v14H5zM14.5 3v4.5H19M8.5 12h7M8.5 16h7',
  history: 'M4 5v4.5h4.5M4.3 9.5A8.5 8.5 0 1 1 3.5 13M12 8v4.5l3 2',
  plus: 'M12 5v14M5 12h14',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14c.8 1.3 2 2 3.5 2s2.7-.7 3.5-2M9 9.5v.1M15 9.5v.1',
  send: 'M4 4.5 21 12 4 19.5 7 12zM7 12h7',
  open: 'M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9',
  trash: 'M4 6.5h16M9.5 6.5V4h5v2.5M6 6.5 7 20h10l1-13.5M10 10.5v6M14 10.5v6',
  chat: 'M4 5h16v11.5h-8.5L7 20.5v-4H4zM8 9.5h8M8 12.5h5',
  close: 'M6 6l12 12M18 6 6 18',
} as const;
export type IconName = keyof typeof PATHS;

/** Decoration only: the button or heading next to it always has words or an aria-label. */
export const Icon = ({ name, size = 20 }: { name: IconName; size?: number }) => (
  <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export const Lifebuoy = () => (
  <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">
    <circle cx="16" cy="16" r="10.5" fill="none" stroke="#fff" strokeWidth="9" />
    <circle cx="16" cy="16" r="10.5" fill="none" stroke="#f0701f" strokeWidth="9" strokeDasharray="8.25 8.25" strokeDashoffset="4.1" />
  </svg>
);
