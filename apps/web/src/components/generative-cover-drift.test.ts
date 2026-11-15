import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile } from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import { PLATES } from './generative-cover'

// The plates' motion is half classes in generative-cover.tsx and half
// @keyframes in styles.css, and neither half says anything about the other.
// Nothing in jsdom can see the join: a drift that has turned around and now
// runs towards register still renders a correct-looking class attribute.
const STYLES = readFileSync(resolve(__dirname, '..', 'styles.css'), 'utf8')

// The block verbatim, and the only place below that reads a theme entry: a
// `--animate-*` moved out of it keeps its value but stops being a utility.
const THEME_BLOCK = STYLES.match(/@theme inline \{[\s\S]*?\n\}/)?.[0]

function shorthand(name: string): string {
  if (!THEME_BLOCK) throw new Error('styles.css has no @theme inline block')
  const match = THEME_BLOCK.match(new RegExp(`--animate-${name}:\\s*([^;]+);`))
  if (!match) throw new Error(`@theme inline has no --animate-${name}`)
  return match[1].replace(/\s+/g, ' ').trim()
}

function keyframeEnds(name: string): { from: string; to: string } {
  const block = STYLES.match(
    new RegExp(`@keyframes ${name} \\{[\\s\\S]*?\\n\\}`),
  )?.[0]
  if (!block) throw new Error(`styles.css has no @keyframes ${name}`)
  const end = (which: 'from' | 'to') => {
    const match = block.match(
      new RegExp(`\\b${which}\\s*\\{\\s*transform:\\s*([^;]+);`),
    )
    if (!match) throw new Error(`@keyframes ${name} has no \`${which}\``)
    return match[1]
  }
  return { from: squash(end('from')), to: squash(end('to')) }
}

const squash = (value: string) => value.replace(/\s+/g, '')

// Compared as numbers, not as text: Tailwind spells one step
// `var(--spacing)` and every other multiple `calc(var(--spacing) * n)`, so a
// keyframe hand-fitted to that spelling reds the build on a Tailwind release
// that normalises either form, with no geometry changed.
function spacingSteps(expression: string): number {
  const value = squash(expression)
  if (value === 'var(--spacing)') return 1
  const match = value.match(/^calc\(var\(--spacing\)\*(-?[\d.]+)\)$/)
  if (!match) throw new Error(`not a multiple of --spacing: ${expression}`)
  return Number(match[1])
}

/** The x and y of a `translate(x, y)`, which hold no commas of their own. */
function translateArgs(transform: string): [string, string] {
  const parts = transform.match(/^translate\((.+)\)$/)?.[1].split(',')
  if (parts?.length !== 2) throw new Error(`not a translate(): ${transform}`)
  return [parts[0], parts[1]]
}

// By the `style` export condition the `@import` in styles.css resolves
// through; the package exposes nothing `require.resolve` can reach.
function twAnimateStylesheet(): string {
  const dir = resolve(__dirname, '../../node_modules/tw-animate-css')
  const manifest: unknown = JSON.parse(
    readFileSync(resolve(dir, 'package.json'), 'utf8'),
  )
  const style = (manifest as { exports?: Record<string, { style?: string }> })
    .exports?.['.']?.style
  if (!style) throw new Error('tw-animate-css exports no stylesheet')
  return readFileSync(resolve(dir, style), 'utf8')
}

// The app's own theme block, plus stand-ins for what it gets from
// `@import 'tailwindcss'` and the plugin beside it. Only the ratios between
// --spacing multiples are asserted, so its value here need not be the real one.
const SHEET = `${twAnimateStylesheet()}
${THEME_BLOCK ?? ''}
@theme {
  --spacing: 0.25rem;
  --ease-out: cubic-bezier(0, 0, 0.2, 1);
}`

const build = async (candidates: string[]) =>
  (await compile(`${SHEET} @tailwind utilities;`)).build(candidates)

const isOffset = (candidate: string) => /^-?translate-/.test(candidate)

/** The x and y a plate's unprefixed offset classes resolve to. */
async function restOffset(classes: string): Promise<[string, string]> {
  const css = await build(classes.split(/\s+/).filter(isOffset))
  const x = css.match(/--tw-translate-x:\s*([^;]+);/)
  const y = css.match(/--tw-translate-y:\s*([^;]+);/)
  if (!x || !y) throw new Error(`no rest offset in: ${classes}`)
  return [x[1].trim(), y[1].trim()]
}

const PLATE_DRIFTS = [
  ['a', 'cover-drift'],
  ['b', 'cover-drift-reverse'],
] as const

describe('the generative cover plates drift', () => {
  it('sweeps each plate a whole rest offset back the way it came', async () => {
    for (const [slot, name] of PLATE_DRIFTS) {
      const { from, to } = keyframeEnds(name)
      expect(from, `${name} from`).toBe('none')

      const rest = await restOffset(PLATES[slot].shift)
      const drift = translateArgs(to)
      for (const [axis, i] of [
        ['x', 0],
        ['y', 1],
      ] as const) {
        const at = spacingSteps(rest[i])
        const by = spacingSteps(drift[i])
        const where = `${name} ${axis}`
        // Against the rest offset and equal to it, which is what carries the
        // pair through register and out the mirrored side: the full
        // misregistration, twice a traverse, instead of a fraction of it that
        // never leaves the registered look.
        //
        // It is also what bounds the pause. The drift rides on `transform`
        // and the plate's way home rides on `translate`, so a plate stopped
        // part-way keeps its share of the drift for as long as the card sits
        // unhovered: rest + drift, which with this sign and size is
        // `at * (1 - f)` for f in [0, 1] — somewhere between register and
        // rest, and never past either.
        expect(Math.sign(by), where).toBe(-Math.sign(at))
        expect(Math.abs(by), where).toBe(Math.abs(at))
      }
    }
  })

  it('opens the reveal too slowly to read as a snap', async () => {
    for (const [slot] of PLATE_DRIFTS) {
      const css = await build(PLATES[slot].shift.split(/\s+/))
      const ms = Number(css.match(/transition-duration:\s*([\d.]+)ms/)?.[1])
      // The slide is the one motion a hover starts with, so it sets whether
      // the card reads as drifting or as snapping into place (VEN-1126).
      expect(ms, slot).toBeGreaterThanOrEqual(1200)
    }
  })

  it('loops both plates, and no faster than a drift', () => {
    for (const [, name] of PLATE_DRIFTS) {
      const animation = shorthand(name)
      expect(animation).toContain(`${name} `)
      expect(animation).toContain('infinite')
      expect(animation.endsWith('alternate'), animation).toBe(true)
      const seconds = Number(animation.match(/\b([\d.]+)s\b/)?.[1] ?? NaN)
      // A floor and a ceiling, like the grain's strength: a loop fast enough
      // reads as a twitch, and one slow enough as nothing moving at all.
      expect(seconds, name).toBeGreaterThanOrEqual(3)
      expect(seconds, name).toBeLessThanOrEqual(10)
    }
  })

  it('pauses the drift between reveals instead of dropping it', async () => {
    for (const [slot, name] of PLATE_DRIFTS) {
      const css = await build(PLATES[slot].shift.split(/\s+/))
      // After the shorthand, which carries an implicit `running` that would
      // otherwise reset this and leave every imageless card drifting unhovered.
      expect(css.indexOf('animation-play-state: paused'), slot).toBeGreaterThan(
        css.indexOf(`animation: ${name} `),
      )
      expect(css, slot).toContain(`animation: ${name} `)
      expect(css, slot).toContain('animation-play-state: paused')
      // Dropping rather than pausing is what makes a plate jump the travel it
      // had covered: Chrome runs no transition out of an animation that has
      // gone away, however long the `transition-transform` on the plate.
      expect(css.match(/animation-play-state: running/g), slot).toHaveLength(3)
    }
  })

  it('still carries the slide into register on a transition', async () => {
    for (const [slot] of PLATE_DRIFTS) {
      const css = await build(PLATES[slot].shift.split(/\s+/))
      // `translate`, not the `transform` the drift owns: the two compose, and
      // only a transition can come back when the pointer leaves.
      expect(css, slot).toContain('transition-property: transform, translate')
      expect(css.match(/--tw-translate-[xy]: 0px;/g), slot).toHaveLength(6)
    }
  })

  it('leaves none of the classes on a plate generating nothing', async () => {
    // Against the zero-candidate build: the plugin stylesheet emits
    // `@property` blocks whatever the candidates are, so an output holding a
    // rule says nothing about this candidate.
    const baseline = await build([])
    const dud: string[] = []
    for (const [slot] of PLATE_DRIFTS) {
      for (const candidate of PLATES[slot].shift.split(/\s+/)) {
        if ((await build([candidate])) === baseline) dud.push(candidate)
      }
    }
    expect(dud).toEqual([])
  })
})
