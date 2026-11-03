import '@tanstack/react-start/server-only'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * The theme tokens, read out of styles.css at test time.
 *
 * Several things outside the stylesheet have to carry the same colours as
 * the theme and cannot read a CSS variable at the moment they are used: the
 * maplibre style's background layer, the PNG app icons, the favicon's own
 * ink, the manifest's `theme_color`. Each one restates a hex, and the whole
 * set has to move together — VEN-1030 turned the app from near-black to
 * paper and every one of them was a separate edit.
 *
 * So the tests assert against this rather than against literals. A literal
 * in a test does not keep the copies in step; it just records which colour
 * they were out of step at.
 */
const STYLES = resolve(__dirname, '..', 'styles.css')

/**
 * One `--token: value;` out of the `:root` block in styles.css.
 *
 * Scoped to that block rather than scanning the file, because the file is
 * mostly prose: the comments explaining these values name the tokens too,
 * and a whole-file scan happily returns a sentence. `cssToken('radius')`
 * did exactly that before this was narrowed — it read a line of a comment
 * instead of throwing for a token that no longer exists.
 */
export function cssToken(name: string): string {
  const root = readFileSync(STYLES, 'utf8').match(/:root\s*\{([\s\S]*?)\n\}/)
  if (!root) throw new Error('styles.css has no :root block')
  // Comments inside the block are prose about the tokens, and say their
  // names — strip them before looking for a declaration.
  const declarations = root[1].replace(/\/\*[\s\S]*?\*\//g, '')
  const match = declarations.match(new RegExp(`--${name}:\\s*([^;]+);`))
  if (!match) throw new Error(`styles.css has no --${name}`)
  return match[1].trim()
}

export const stylesSource = (): string => readFileSync(STYLES, 'utf8')

/**
 * WCAG relative luminance of a `#rrggbb` colour.
 *
 * Throws on anything else rather than coercing: `parseInt` on an `rgba()` or
 * `oklch()` token gives NaN, which falls through these formulas as black —
 * so a contrast assertion would pass for a colour nothing like the one it
 * names. `:root` already holds three `rgba()` tokens.
 */
export function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) {
    throw new Error(`not a #rrggbb colour: ${hex}`)
  }
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * `hex` at `alpha` painted over `under`, as the colour that results.
 *
 * For the claims about translucent layers — a `bg-background/90` panel over
 * an arbitrary photograph, ink at `text-foreground/70` on top of it. Those
 * are the two things a contrast ratio cannot be computed from directly: a
 * token with a slash is not a colour until something is behind it.
 *
 * Blended on the 0–255 channels and not on linear light, because that is
 * what a browser does — CSS alpha compositing happens in the sRGB space the
 * colours are written in, so compositing in linear light here would report a
 * ratio the screen never shows.
 */
export function composite(hex: string, alpha: number, under: string): string {
  if (!(alpha >= 0 && alpha <= 1)) throw new Error(`not an alpha: ${alpha}`)
  const channels = (colour: string): number[] => {
    if (!/^#[0-9a-f]{6}$/i.test(colour)) {
      throw new Error(`not a #rrggbb colour: ${colour}`)
    }
    const n = parseInt(colour.slice(1), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const [over, below] = [channels(hex), channels(under)]
  return `#${over
    .map((v, i) =>
      Math.round(v * alpha + (below[i] ?? 0) * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
