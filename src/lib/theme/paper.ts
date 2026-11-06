// The viewer's paper colour: what the site uses in place of white. Stored in the
// browser rather than a cookie because pages are cached publicly, so the server
// can't vary its HTML by viewer. PAPER_INIT_SCRIPT applies it before first paint.
const STORAGE_KEY = 'venue-paper'
const HEX = /^#[0-9a-f]{6}$/i

export const DEFAULT_PAPER = '#fafafa'

export const PAPER_INIT_SCRIPT = `try{var c=localStorage.getItem(${JSON.stringify(STORAGE_KEY)});if(c&&${HEX}.test(c)){var r=document.documentElement;r.style.setProperty('--paper',c);r.dataset.paper=''}}catch(e){}`

export function readPaper(): string | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored && HEX.test(stored) ? stored : null
  } catch {
    return null
  }
}

function applyPaper(color: string | null): void {
  const root = document.documentElement
  if (color) {
    root.style.setProperty('--paper', color)
    root.dataset.paper = ''
  } else {
    root.style.removeProperty('--paper')
    delete root.dataset.paper
  }
}

// Applied even if storage is blocked, so the choice still holds for this page.
export function setPaper(color: string | null): void {
  applyPaper(color)
  try {
    if (color) localStorage.setItem(STORAGE_KEY, color)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Private windows and blocked site data: nothing to persist to.
  }
}

// WCAG contrast of the site's ink on this colour, to warn before text gets lost.
export function inkContrast(color: string): number {
  const channel = (start: number) => {
    const c = parseInt(color.slice(start, start + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const paper = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  const INK_LUMINANCE = 0.0115 // #1c1c17
  return (paper + 0.05) / (INK_LUMINANCE + 0.05)
}
