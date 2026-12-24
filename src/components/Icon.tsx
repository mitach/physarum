import { memo } from 'react'

/** Drawn for a 16 by 16 grid with a 1.4 line, so they stay sharp at that size. */
const PATHS = {
  add: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  down: 'M4 6.2l4 4 4-4',
  right: 'M6.2 4l4 4-4 4',
  check: 'M3 8.5l3.2 3.2L13 4.8',
  search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.4 10.4l3.1 3.1',
  terminal: 'M2 3.5h12v9H2zM4.6 6.2L6.4 8l-1.8 1.8M8 10h3',
  tasks: 'M2.5 3h3v10h-3zM6.7 3h3v6.5h-3zM10.9 3h2.6v8h-2.6z',
  list: 'M6 4h7.5M6 8h7.5M6 12h7.5M2.5 4h.01M2.5 8h.01M2.5 12h.01',
  lead: 'M8 5.6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM3.6 14a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM12.4 14a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM8 5.6v2.6M8 8.2c-2.6 0-4.2.6-4.4 2.4M8 8.2c2.6 0 4.2.6 4.4 2.4',
  team: 'M6 7.6a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8zM1.8 13.4c.2-2.4 1.8-3.8 4.2-3.8s4 1.4 4.2 3.8M10.8 7.4a2 2 0 1 0-.6-3.9M11.6 9.8c1.6.3 2.5 1.5 2.6 3.2',
  night: 'M13.4 9.6A5.8 5.8 0 0 1 6.4 2.6a5.8 5.8 0 1 0 7 7z',
  branch: 'M4.5 5.4a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM4.5 14a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM11.5 6.9a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM4.5 5.4v5.2M11.5 6.9c0 2.4-3.6 1.8-6.2 3.9',
  broadcast: 'M8 9.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zM5.2 10.8a4 4 0 0 1 0-5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.2 12.8a6.8 6.8 0 0 1 0-9.6M12.8 3.2a6.8 6.8 0 0 1 0 9.6',
  settings: 'M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM6 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  keyboard: 'M1.8 4h12.4v8H1.8zM4.3 6.5h.01M6.8 6.5h.01M9.3 6.5h.01M11.7 6.5h.01M5 9.5h6',
  restart: 'M13 8a5 5 0 1 1-1.6-3.7M13.2 2.4v2.4h-2.4',
  undo: 'M5.6 3L2.8 5.8l2.8 2.8M2.8 5.8h6.4a3.7 3.7 0 0 1 0 7.4H5.4',
  maximize: 'M9.5 2.8h3.7v3.7M6.5 13.2H2.8V9.5M13.2 2.8L9.2 6.8M2.8 13.2l4-4',
  restore: 'M13.2 6.8H9.2V2.8M2.8 9.2h4v4M9.2 6.8l4-4M6.8 9.2l-4 4',
  splitRight: 'M2.2 3h11.6v10H2.2zM8 3v10',
  splitDown: 'M2.2 3h11.6v10H2.2zM2.2 8h11.6',
  grid: 'M2.5 2.5h4.6v4.6H2.5zM8.9 2.5h4.6v4.6H8.9zM2.5 8.9h4.6v4.6H2.5zM8.9 8.9h4.6v4.6H8.9z',
  folder: 'M2 4.2c0-.5.4-.9.9-.9h3l1.5 1.8h5.7c.5 0 .9.4.9.9v6c0 .5-.4.9-.9.9H2.9a.9.9 0 0 1-.9-.9z',
  edit: 'M9.9 3.6l2.5 2.5M3 13l.6-2.9 7.2-7.2a1 1 0 0 1 1.4 0l.9.9a1 1 0 0 1 0 1.4L5.9 12.4z',
  trash: 'M3 4.5h10M6.3 4.5V3h3.4v1.5M4.2 4.5l.6 8.5h6.4l.6-8.5M6.8 7v3.8M9.2 7v3.8',
  play: 'M5 3.4v9.2l7.4-4.6z',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  chore: 'M13.3 6.6A5.5 5.5 0 0 0 3 5.6M2.7 9.4A5.5 5.5 0 0 0 13 10.4M2.7 2.6v3.2h3.2M13.3 13.4v-3.2h-3.2',
  chart: 'M2.5 13.5h11M4.5 11V8M8 11V3.5M11.5 11V6',
  report: 'M3 2.5h10v11H3zM5.6 10.8V8.6M8 10.8V5.2M10.4 10.8V7',
  bell: 'M8 2.2a3.8 3.8 0 0 0-3.8 3.8c0 3.6-1.4 4.6-1.4 5.4h10.4c0-.8-1.4-1.8-1.4-5.4A3.8 3.8 0 0 0 8 2.2zM6.6 13.4a1.5 1.5 0 0 0 2.8 0',
  palette: 'M8 2a6 6 0 1 0 0 12c1 0 1.4-.7 1.2-1.5-.3-1.2.4-2 1.6-2H12a2 2 0 0 0 2-2.1A6.1 6.1 0 0 0 8 2zM5 8.4h.01M6.2 5.4h.01M9.6 5h.01',
  spark: 'M8 2l1.4 4.1L13.5 8l-4.1 1.9L8 14l-1.4-4.1L2.5 8l4.1-1.9z',
  clock: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 4.8V8l2.2 1.4',
  template: 'M3.2 2.5h9.6v11H3.2zM5.6 5.5h4.8M5.6 8h4.8M5.6 10.5h2.6',
  eye: 'M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8zM8 9.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  shield: 'M8 2l5 1.9v3.7c0 3.1-2 5.3-5 6.4-3-1.1-5-3.3-5-6.4V3.9zM5.8 8l1.6 1.6 2.9-3',
  map: 'M3.5 5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12.5 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5.5 14a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM4.9 3.9l6.1.8M4 5l1.2 6M12.4 6.5l-.3 4M7 12.4l3.5-.3',
  copy: 'M5.5 5.5h7.8v7.8H5.5zM3.7 10.5H2.7V2.7h7.8v1',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.4v3.4M8 5.2h.01',
  warn: 'M8 2.6l6 10.6H2zM8 6.6v3M8 11.4h.01',
  file: 'M4 2h5l3.2 3.2V14H4zM9 2v3.2h3.2',
  globe: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM2 8h12M8 2c2 1.8 2.8 3.8 2.8 6S10 12.2 8 14c-2-1.8-2.8-3.8-2.8-6S6 3.8 8 2z',
  back: 'M13 8H3M7 4L3 8l4 4',
  phone: 'M5 1.8h6v12.4H5zM7.4 12h1.2',
  outside: 'M7 3.5H3v9.5h9.5V9M9.5 2.8h3.7v3.7M13 3L7.5 8.5',
  arrow: 'M3 8h10M9 4l4 4-4 4'
} as const

export type IconName = keyof typeof PATHS

export const Icon = memo(function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return <svg className="ico" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path d={PATHS[name]} /></svg>
})

/** The app's mark: one mold, several places at once. */
export const Logo = memo(function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="170 120 720 780" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="62" strokeLinecap="round">
        <path d="M250 250Q340 420 440 480M720 215Q570 340 520 460M560 520Q700 520 815 560M560 580Q610 690 650 810M420 580Q350 690 235 745" />
        <path strokeWidth="40" d="M720 215Q840 380 820 560M235 745Q440 840 650 810" />
      </g>
      <g fill="currentColor"><circle cx="250" cy="250" r="66" /><circle cx="720" cy="215" r="84" /><circle cx="815" cy="560" r="58" /><circle cx="650" cy="810" r="76" /><circle cx="235" cy="745" r="62" /></g>
      <circle cx="490" cy="530" r="81" fill="none" stroke="currentColor" strokeWidth="62" />
    </svg>
  )
})
