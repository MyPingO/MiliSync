import type { CSSProperties } from 'react';

export type IconName = 'add' | 'arrow' | 'check' | 'chevron' | 'clock' | 'close' | 'download' | 'file' | 'folder' | 'history' | 'info' | 'merge' | 'pause' | 'share' | 'shield' | 'spark' | 'upload' | 'warning';

const iconPaths: Record<IconName, string[]> = {
  add: ['M12 5v14M5 12h14'],
  arrow: ['M5 12h14m-6-6 6 6-6 6'],
  check: ['m5 12 4 4L19 6'],
  chevron: ['m9 5 7 7-7 7'],
  clock: ['M12 8v5l3 2', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0'],
  close: ['m6 6 12 12M6 18 18 6'],
  download: ['M12 3v12m-4-4 4 4 4-4', 'M5 16v4h14v-4'],
  file: ['M14 3H6a1 1 0 0 0-1 1v16h14V8l-5-5Z', 'M14 3v5h5M8 12h8M8 16h5'],
  folder: ['M3 6V4h6l2 3h10v13H3V6Z'],
  history: ['M3 11a9 9 0 1 1 2 7', 'M3 5v6h6M12 7v5l3 2'],
  info: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', 'M12 11v6M12 7v.01'],
  merge: ['M6 3v5c0 5 12 3 12 8v5M18 3v18', 'm15 6 3-3 3 3', 'M3 3h6'],
  pause: ['M8 5v14M16 5v14'],
  share: ['M16 7 8 11m0 2 8 4', 'M21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M9 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
  shield: ['m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z', 'm8 12 3 3 5-6'],
  spark: ['m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z'],
  upload: ['M12 17V5m-4 4 4-4 4 4', 'M4 16v5h16v-5'],
  warning: ['m12 3 10 18H2L12 3Z', 'M12 9v5M12 17v.01'],
};

export function Icon({ name, size = 18, className, style }: { name: IconName; size?: number; className?: string; style?: CSSProperties }) {
  return <svg className={className} style={style} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {iconPaths[name].map((path, index) => <path d={path} key={index} />)}
  </svg>;
}

export function BrandMark({ size = 32 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <rect x="1" y="1" width="38" height="38" rx="11" fill="currentColor" opacity=".13" />
    <path d="M12 12v5c0 7 16-1 16 6v5M28 12v16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="12" cy="11" r="3" fill="currentColor" />
    <circle cx="28" cy="11" r="3" fill="currentColor" />
    <circle cx="28" cy="29" r="3" fill="currentColor" />
  </svg>;
}
