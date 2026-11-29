import '@tanstack/react-start/server-only'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Theme tokens read from styles.css, so tests assert against the stylesheet
// rather than restating hex literals that drift out of step.
const STYLES = resolve(__dirname, '..', 'styles.css')

export type Mode = 'light' | 'dark'

type Rgba = { r: number; g: number; b: number; a: number }

/** One theme block only: the file's comments name tokens too, and a whole-file scan matches them. */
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

function declaration(name: string, mode: Mode): string {
  const own = block(mode).match(new RegExp(`--${name}:\\s*([^;]+);`))
  // Dark overrides a subset and inherits the rest from :root.
  if (!own) {
    if (mode === 'dark') return declaration(name, 'light')
    throw new Error(`styles.css has no --${name}`)
  }
  return own[1].trim()
}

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

/** Evaluates `var()` and sRGB `color-mix()` only; anything else throws rather than reading as black. */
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
    // Premultiplied, as `color-mix()` does: mixing into `transparent` must thin, not darken.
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

export function cssToken(name: string, mode: Mode = 'light'): string {
  return format(resolve_(declaration(name, mode), mode))
}

export function cssTokenSource(name: string, mode: Mode = 'light'): string {
  return declaration(name, mode)
}

export function cssTokenNames(mode: Mode): string[] {
  return [...block(mode).matchAll(/--([\w-]+):/g)].map((m) => m[1])
}

/** The `riso-grain` utility's tile, as an SVG document. */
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

/** WCAG relative luminance; throws on anything but `#rrggbb`, since `parseInt` of `rgba()` reads as black. */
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

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * `hex` at `alpha` over `under`. Blended on sRGB channels, not linear light,
 * because that is what a browser does.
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
