// Stored in the browser, not a cookie: pages are cached publicly, so the HTML
// can't vary by viewer. THEME_INIT_SCRIPT applies it before first paint.
const INK_KEY = 'venue-ink'
const DARK_KEY = 'venue-dark'
const HEX = /^#[0-9a-f]{6}$/i

// Mirrors --ink-default in styles.css (the token the picker overrides).
const DEFAULT_INK_LIGHT = '#1c1c17'
const DEFAULT_INK_DARK = '#ecece6'
const PAPER_LUMINANCE_LIGHT = 0.956 // #fafafa
const PAPER_LUMINANCE_DARK = 0.007 // #141412

export const THEME_INIT_SCRIPT = `try{var r=document.documentElement,c=localStorage.getItem(${JSON.stringify(INK_KEY)});if(c&&${HEX}.test(c)){r.style.setProperty('--ink',c);r.dataset.ink=''}if(localStorage.getItem(${JSON.stringify(DARK_KEY)})==='1')r.classList.add('dark')}catch(e){}`

export function defaultInk(dark: boolean): string {
  return dark ? DEFAULT_INK_DARK : DEFAULT_INK_LIGHT
}

export function readInk(): string | null {
  try {
    const stored = localStorage.getItem(INK_KEY)
    return stored && HEX.test(stored) ? stored : null
  } catch {
    return null
  }
}

export function isDark(): boolean {
  return document.documentElement.classList.contains('dark')
}

export function setInk(color: string | null): void {
  const root = document.documentElement
  if (color) {
    root.style.setProperty('--ink', color)
    root.dataset.ink = ''
  } else {
    root.style.removeProperty('--ink')
    delete root.dataset.ink
  }
  try {
    if (color) localStorage.setItem(INK_KEY, color)
    else localStorage.removeItem(INK_KEY)
  } catch {
  }
}

export function setDark(dark: boolean): void {
  document.documentElement.classList.toggle('dark', dark)
  try {
    if (dark) localStorage.setItem(DARK_KEY, '1')
    else localStorage.removeItem(DARK_KEY)
  } catch {
  }
}

export function paperContrast(color: string, dark: boolean): number {
  const channel = (start: number) => {
    const c = parseInt(color.slice(start, start + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const ink = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  const paper = dark ? PAPER_LUMINANCE_DARK : PAPER_LUMINANCE_LIGHT
  return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05)
}
