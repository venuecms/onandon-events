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

/** Which of the stylesheet's two token blocks to read. */
export type Mode = 'light' | 'dark'

/** An sRGB colour with an alpha, which is what every token resolves to. */
type Rgba = { r: number; g: number; b: number; a: number }

/**
 * The declarations in one theme block, comments stripped.
 *
 * Scoped to the block rather than scanning the file, because the file is
 * mostly prose: the comments explaining these values name the tokens too,
 * and a whole-file scan happily returns a sentence. `cssToken('radius')`
 * did exactly that before this was narrowed — it read a line of a comment
 * instead of throwing for a token that no longer exists.
 */
function block(mode: Mode): string {
  const css = readFileSync(STYLES, 'utf8')
  const match = css.match(
    mode === 'light'
      ? /:root\s*\{([\s\S]*?)\n\}/
      : /\n\.dark\s*\{([\s\S]*?)\n\}/,
  )
  if (!match) throw new Error(`styles.css has no ${mode} theme block`)
  return match[1].replace(/\/\*[\s\S]*?\*\//g, '')
}

/** The raw, unresolved right-hand side of one `--token:` declaration. */
function declaration(name: string, mode: Mode): string {
  const own = block(mode).match(new RegExp(`--${name}:\\s*([^;]+);`))
  // Dark mode overrides a subset of the tokens and inherits the rest, which
  // is how the stylesheet is written — so a miss there falls back to :root
  // rather than throwing, or every derived token would have to be restated.
  if (!own) {
    if (mode === 'dark') return declaration(name, 'light')
    throw new Error(`styles.css has no --${name}`)
  }
  return own[1].trim()
}

/** Split on commas that are not inside parentheses. */
function splitArgs(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of input) {
    if (char === '(') depth++
    else if (char === ')') depth--
    if (char === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else current += char
  }
  parts.push(current.trim())
  return parts
}

/**
 * A token value reduced to an actual colour.
 *
 * The theme derives every grey from `--foreground` with `color-mix()`, so a
 * token's declaration is usually a formula and not a colour: asserting
 * against the literal text would only record that someone wrote a mix, not
 * which colour it comes out as. This evaluates the same two constructs the
 * stylesheet uses — `var()` and sRGB `color-mix()` — and nothing else, so an
 * unsupported function throws instead of being silently read as black.
 */
function resolve_(value: string, mode: Mode): Rgba {
  const input = value.trim()

  const hex = input.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((d) => d + d)
            .join('')
        : hex[1]
    const n = parseInt(digits, 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
  }

  if (input === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }

  const variable = input.match(/^var\(\s*--([\w-]+)\s*\)$/)
  if (variable) return resolve_(declaration(variable[1], mode), mode)

  const mix = input.match(/^color-mix\(([\s\S]+)\)$/i)
  if (mix) {
    const [space, first, second] = splitArgs(mix[1])
    if (space.trim() !== 'in srgb') {
      throw new Error(`only sRGB mixes are resolved here: ${input}`)
    }
    const share = first.match(/^([\s\S]+?)\s+([\d.]+)%$/)
    if (!share) throw new Error(`a mix needs an explicit percentage: ${first}`)
    const weight = Number(share[2]) / 100
    const top = resolve_(share[1], mode)
    const bottom = resolve_(second, mode)
    // Mixed on premultiplied channels, which is what `color-mix()` does: the
    // theme mixes ink into `transparent` for the border and ring tokens, and
    // straight-alpha interpolation would drag those toward black instead of
    // just thinning them.
    const alpha = top.a * weight + bottom.a * (1 - weight)
    const channel = (key: 'r' | 'g' | 'b'): number =>
      alpha === 0
        ? 0
        : Math.round(
            (top[key] * top.a * weight +
              bottom[key] * bottom.a * (1 - weight)) /
              alpha,
          )
    return { r: channel('r'), g: channel('g'), b: channel('b'), a: alpha }
  }

  throw new Error(`cannot resolve the token value: ${input}`)
}

/** `#rrggbb`, or `rgba(...)` when the colour is not opaque. */
function format(colour: Rgba): string {
  if (colour.a >= 1) {
    return `#${[colour.r, colour.g, colour.b]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')}`
  }
  return `rgba(${colour.r}, ${colour.g}, ${colour.b}, ${Number(
    colour.a.toFixed(4),
  )})`
}

/**
 * One theme token out of styles.css, resolved to the colour it renders as.
 *
 * `cssToken('card')` returns a hex whether the stylesheet spells the card as
 * a literal or as a mix of the ink into the paper, which is what lets the
 * contrast assertions keep meaning the same thing after VEN-1038 moved the
 * greys onto `--foreground`.
 */
export function cssToken(name: string, mode: Mode = 'light'): string {
  return format(resolve_(declaration(name, mode), mode))
}

/** The unresolved text of a token, for asserting on the derivation itself. */
export function cssTokenSource(name: string, mode: Mode = 'light'): string {
  return declaration(name, mode)
}

/** Every `--token` a theme block declares. */
export function cssTokenNames(mode: Mode): string[] {
  return [...block(mode).matchAll(/--([\w-]+):/g)].map((m) => m[1])
}

/**
 * The grain tile out of the `riso-grain` utility, as an SVG document.
 *
 * Read from the stylesheet rather than restated in the test, for the reason
 * `cssToken` reads the colours: a copy of the tile in a test only records
 * which noise the grain used to be made of.
 */
export function grainMask(): string {
  const utility = stylesSource().match(
    /@utility riso-grain \{([\s\S]*?)\n\}/,
  )?.[1]
  if (!utility) throw new Error('styles.css has no riso-grain utility')
  const url = utility.match(/mask-image:\s*url\("data:image\/svg\+xml,(.*?)"\)/)
  if (!url) {
    throw new Error('riso-grain does not mask with an inline SVG tile')
  }
  return decodeURIComponent(url[1])
}

/** The `opacity` one rule declares, as a number. */
export function ruleOpacity(selector: string): number {
  const rule = stylesSource().match(
    new RegExp(
      `${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\n\\}`,
    ),
  )?.[1]
  if (!rule) throw new Error(`styles.css has no ${selector} rule`)
  const opacity = rule.match(/\bopacity:\s*([\d.]+);/)
  if (!opacity) throw new Error(`${selector} declares no opacity`)
  return Number(opacity[1])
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
