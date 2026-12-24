import type { ITheme } from '@xterm/xterm'

export type ThemeId = 'forest' | 'midnight' | 'agar' | 'contrast'
export type AccentId = 'amber' | 'moss' | 'coral' | 'sky' | 'violet'

export const THEMES: { id: ThemeId; name: string; about: string }[] = [
  { id: 'forest', name: 'Forest floor', about: 'Dark and warm' },
  { id: 'midnight', name: 'Midnight', about: 'Dark and blue' },
  { id: 'agar', name: 'Agar', about: 'Light' },
  { id: 'contrast', name: 'Contrast', about: 'Black and clear' }
]
export const ACCENTS: { id: AccentId; name: string }[] = [
  { id: 'amber', name: 'Amber' },
  { id: 'moss', name: 'Moss' },
  { id: 'coral', name: 'Coral' },
  { id: 'sky', name: 'Sky' },
  { id: 'violet', name: 'Violet' }
]

const dark: ITheme = {
  background: '#141816',
  foreground: '#d9dfdb',
  cursor: '#f2c14e',
  cursorAccent: '#141816',
  selectionBackground: '#3b4a44',
  black: '#26302b',
  red: '#ec8074',
  green: '#8cc98a',
  yellow: '#e9be63',
  blue: '#7fb0e0',
  magenta: '#c899d6',
  cyan: '#72c4b8',
  white: '#ced6d1',
  brightBlack: '#74827b',
  brightRed: '#f59e93',
  brightGreen: '#a9dda5',
  brightYellow: '#f6d68b',
  brightBlue: '#a2c8ee',
  brightMagenta: '#dcb6e6',
  brightCyan: '#97dbd0',
  brightWhite: '#f4f7f5'
}

const TERMINALS: Record<ThemeId, ITheme> = {
  forest: dark,
  midnight: { ...dark, background: '#111622', foreground: '#d8dfec', cursorAccent: '#111622', selectionBackground: '#33425f', black: '#232c3f', brightBlack: '#727f98' },
  agar: {
    background: '#fdfcf8',
    foreground: '#2a2e27',
    cursor: '#8a5d00',
    cursorAccent: '#fdfcf8',
    selectionBackground: '#e6dcbc',
    black: '#2a2e27',
    red: '#b3362a',
    green: '#35752f',
    yellow: '#8a5d00',
    blue: '#2460a7',
    magenta: '#8a3f9c',
    cyan: '#17716a',
    white: '#5d635a',
    brightBlack: '#6d746a',
    brightRed: '#c2453a',
    brightGreen: '#3d7f36',
    brightYellow: '#946600',
    brightBlue: '#2d6cb8',
    brightMagenta: '#994cab',
    brightCyan: '#1e7c74',
    brightWhite: '#1a1d18'
  },
  contrast: { ...dark, background: '#000000', foreground: '#ffffff', cursorAccent: '#000000', selectionBackground: '#4a5a80', black: '#3a3a3a', brightBlack: '#a0a0a0' }
}

export function terminalTheme(id: ThemeId): ITheme {
  const theme = TERMINALS[id] ?? dark
  return { ...theme, scrollbarSliderBackground: `${theme.foreground}2b`, scrollbarSliderHoverBackground: `${theme.foreground}4d`, scrollbarSliderActiveBackground: `${theme.foreground}66`, overviewRulerBorder: '#00000000' }
}

/** The rest of the colors are in `styles/tokens.css`, chosen by these attributes. */
export function applyTheme(theme: ThemeId, accent: AccentId): void {
  document.documentElement.dataset.theme = theme
  document.documentElement.dataset.accent = accent
}
