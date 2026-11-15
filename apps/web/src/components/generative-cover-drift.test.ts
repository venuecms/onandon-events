import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile } from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import { PLATES } from './generative-cover'

// The plates' motion is split across two files — the offsets, the states and
// the slide into register are classes in generative-cover.tsx, the drift that
// loops on top of them is @keyframes in styles.css — and neither half says
// anything about the other. Nothing in jsdom can see the join: a drift that
// has turned around and now runs *towards* register still renders a
// correct-looking class attribute, and leaves plates paused in register.
const STYLES = readFileSync(resolve(__dirname, '..', 'styles.css'), 'utf8')

/** The `animation` shorthand one `--animate-*` theme entry names. */
function shorthand(name: string): string {
  const match = STYLES.match(new RegExp(`--animate-${name}:\\s*([^;]+);`))
  if (!match) throw new Error(`styles.css has no --animate-${name}`)
  return match[1].replace(/\s+/g, ' ').trim()
}

/** One keyframe block's two ends, as the `transform` each declares. */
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
    return match[1].replace(/\s+/g, ' ').trim()
  }
  return { from: end('from'), to: end('to') }
}

/** Compared without whitespace, which prettier wraps where it likes. */
const squash = (value: string) => value.replace(/\s+/g, '')

/**
 * How many --spacing steps one length expression is.
 *
 * Both sides of the geometry below are compared as these numbers rather than
 * as text: Tailwind spells one step `var(--spacing)` and every other multiple
 * `calc(var(--spacing) * n)`, and matching a keyframe to that spelling by
 * hand would turn a Tailwind release that normalised either form into a red
 * build with nothing about the drawing changed.
 */
function spacingSteps(expression: string): number {
  // Squashed, since prettier wraps the keyframes' calls where it likes and
  // Tailwind spaces its operators where it likes.
  const value = squash(expression)
  if (value === 'var(--spacing)') return 1
  const match = value.match(/^calc\(var\(--spacing\)\*(-?[\d.]+)\)$/)
  if (!match) throw new Error(`not a multiple of --spacing: ${expression}`)
  return Number(match[1])
}

/** The x and y of a `translate(x, y)`, which hold no commas of their own. */
function translateArgs(transform: string): [string, string] {
  const match = transform.match(/^translate\((.+)\)$/)
  const parts = match?.[1].split(',')
  if (parts?.length !== 2) throw new Error(`not a translate(): ${transform}`)
  return [parts[0], parts[1]]
}

// Read off the same `style` export condition the `@import` in styles.css
// resolves through — the package exposes nothing else, so `require.resolve`
// throws on the bare specifier and on the file under it alike.
const TW_ANIMATE_DIR = resolve(__dirname, '../../node_modules/tw-animate-css')

function twAnimateStylesheet(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(resolve(TW_ANIMATE_DIR, 'package.json'), 'utf8'),
  )
  const style = (manifest as { exports?: Record<string, { style?: string }> })
    .exports?.['.']?.style
  if (!style) throw new Error('tw-animate-css exports no stylesheet')
  return readFileSync(resolve(TW_ANIMATE_DIR, style), 'utf8')
}

// The real declarations, so what compiles below is what the stylesheet says,
// against a stand-in for the theme the app gets from `@import 'tailwindcss'`
// — these candidates need the spacing scale and one easing curve out of it,
// and `running` and `paused` out of the plugin styles.css imports next to it.
const THEME = `${twAnimateStylesheet()}
@theme inline {
  --animate-cover-drift: ${shorthand('cover-drift')};
  --animate-cover-drift-reverse: ${shorthand('cover-drift-reverse')};
}
@theme {
  --spacing: 0.25rem;
  --ease-out: cubic-bezier(0, 0, 0.2, 1);
}`

const build = async (candidates: string[]) =>
  (await compile(`${THEME} @tailwind utilities;`)).build(candidates)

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
  it('runs each plate away from register, by a fraction of its rest offset', async () => {
    for (const [slot, name] of PLATE_DRIFTS) {
      const { from, to } = keyframeEnds(name)
      // Starting at `none` is what keeps an untouched card exactly as it
      // renders today: the drift contributes nothing until it is run.
      expect(from, `${name} from`).toBe('none')

      const rest = await restOffset(PLATES[slot].shift)
      const drift = translateArgs(squash(to))
      for (const [axis, i] of [
        ['x', 0],
        ['y', 1],
      ] as const) {
        const at = spacingSteps(rest[i])
        const by = spacingSteps(drift[i])
        const where = `${name} ${axis}`
        // Away from register, not across it: the loop is only ever paused,
        // so every point on it has to be a state a card can be left in, and
        // a drift that crossed over would leave cards looking sharp.
        expect(Math.sign(by), where).toBe(Math.sign(at))
        // And short of a whole offset. The far end is the furthest from rest
        // a pause can strand a card, and at a whole offset it both doubled
        // the misregistration and cancelled the slide it rides on — a hover
        // held past one traverse put the plate back where it started.
        expect(Math.abs(by), where).toBeGreaterThan(0)
        expect(Math.abs(by), where).toBeLessThan(Math.abs(at))
      }
    }
  })

  it('loops both plates, and no faster than a drift', () => {
    for (const [, name] of PLATE_DRIFTS) {
      const animation = shorthand(name)
      expect(animation).toContain(`${name} `)
      // The whole point of the slow travel: it has to keep going for as long
      // as the pointer is on the card, and turn around rather than jump the
      // travel to restart a cycle.
      expect(animation).toContain('infinite')
      expect(animation.endsWith('alternate'), animation).toBe(true)
      const seconds = Number(animation.match(/\b([\d.]+)s\b/)?.[1] ?? NaN)
      // A floor and a ceiling, like the grain's strength: the one-shot slide
      // this loops over took 300ms and a loop that fast reads as a twitch,
      // while one slow enough reads as nothing moving at all.
      expect(seconds, name).toBeGreaterThanOrEqual(3)
      expect(seconds, name).toBeLessThanOrEqual(10)
    }
  })

  it('pauses the drift between reveals instead of dropping it', async () => {
    for (const [slot, name] of PLATE_DRIFTS) {
      const css = await build(PLATES[slot].shift.split(/\s+/))
      expect(css, slot).toContain(`animation: ${name} `)
      expect(css, slot).toContain('animation-play-state: paused')
      // One per reveal state. Dropping the animation rather than pausing it
      // is what makes a plate jump the travel it had covered the moment a
      // pointer leaves: Chrome runs no transition out of an animation that
      // has gone away, however long the `transition-transform` on the plate.
      expect(css.match(/animation-play-state: running/g), slot).toHaveLength(3)
    }
  })

  it('still carries the slide into register on a transition', async () => {
    for (const [slot] of PLATE_DRIFTS) {
      const css = await build(PLATES[slot].shift.split(/\s+/))
      // `translate` and not `transform`, which the drift owns — the two
      // compose, and only this half is a transition, so only this half can
      // come back when the pointer leaves.
      expect(css, slot).toContain('transition-property: transform, translate')
      expect(css.match(/--tw-translate-[xy]: 0px;/g), slot).toHaveLength(6)
    }
  })

  it('leaves none of the classes on a plate generating nothing', async () => {
    // Against the zero-candidate build, not against `{`: the plugin
    // stylesheet above emits `@property` blocks whatever the candidates are,
    // so an output "containing a rule" says nothing about this candidate.
    const baseline = await build([])
    const dud: string[] = []
    for (const [slot] of PLATE_DRIFTS) {
      for (const candidate of PLATES[slot].shift.split(/\s+/)) {
        if ((await build([candidate])) === baseline) dud.push(candidate)
      }
    }
    // An `animate-*` naming a theme entry that is not there compiles to
    // nothing at all, silently, and the plate then renders exactly as it does
    // today minus every trace of the motion.
    expect(dud).toEqual([])
  })
})
