import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile } from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import { PLATES } from './generative-cover'

// The plates' motion is split across two files — the offsets and the states
// are classes in generative-cover.tsx, the speed and the travel are
// @keyframes in styles.css — and neither half says anything about the other.
// Nothing in jsdom can see the join: a plate whose rest offset has drifted
// off the keyframe's end still renders a correct-looking class attribute and
// then jumps that far the moment a pointer arrives.
const STYLES = readFileSync(resolve(__dirname, '..', 'styles.css'), 'utf8')

const KEYFRAMES = STYLES.match(/@keyframes cover-drift \{[\s\S]*?\n\}/)?.[0]

/** The `animation` shorthand one `--animate-*` theme entry names. */
function shorthand(name: string): string {
  const match = STYLES.match(new RegExp(`--animate-${name}:\\s*([^;]+);`))
  if (!match) throw new Error(`styles.css has no --animate-${name}`)
  return match[1].replace(/\s+/g, ' ').trim()
}

/** The `translate` the keyframes hold a plate at, at one end of the travel. */
function keyframeEnd(end: 'from' | 'to'): string {
  if (!KEYFRAMES) throw new Error('styles.css has no cover-drift keyframes')
  const match = KEYFRAMES.match(
    new RegExp(`\\b${end}\\s*\\{\\s*translate:\\s*([^;]+);`),
  )
  if (!match) throw new Error(`the cover-drift keyframes have no \`${end}\``)
  return match[1].replace(/\s+/g, ' ').trim()
}

// The real declarations, so what compiles below is what the stylesheet says,
// against a stand-in for the theme the app gets from `@import 'tailwindcss'`
// — these candidates need the spacing scale out of it, and `running` and
// `paused` out of the plugin, which the app imports on the next line of
// styles.css. The keyframes are deliberately left out: a block of them in
// the input is a block of them in the output, and the dud check below reads
// the output for whether a candidate produced a rule at all.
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

const TW_ANIMATE = twAnimateStylesheet()

const THEME = `${TW_ANIMATE}
@theme inline {
  --animate-cover-drift: ${shorthand('cover-drift')};
  --animate-cover-drift-reverse: ${shorthand('cover-drift-reverse')};
}
@theme {
  --spacing: 0.25rem;
}`

const build = async (candidates: string[]) =>
  (await compile(`${THEME} @tailwind utilities;`)).build(candidates)

/** The `translate` a plate's unprefixed offset classes resolve to. */
async function restOffset(classes: string): Promise<string> {
  const css = await build(classes.split(/\s+/).filter(isOffset))
  const x = css.match(/--tw-translate-x:\s*([^;]+);/)
  const y = css.match(/--tw-translate-y:\s*([^;]+);/)
  if (!x || !y) throw new Error(`no rest offset in: ${classes}`)
  return `${x[1].trim()} ${y[1].trim()}`
}

const isOffset = (candidate: string) => /^-?translate-/.test(candidate)

const PLATE_ENDS = [
  // Plate a plays the keyframes forwards, so it starts on `from`; b runs
  // `alternate-reverse` and starts on `to`.
  ['a', 'from', 'alternate'],
  ['b', 'to', 'alternate-reverse'],
] as const

describe('the generative cover plates drift', () => {
  it('starts each plate on the end of the travel it already stands at', async () => {
    for (const [slot, end] of PLATE_ENDS) {
      expect(await restOffset(PLATES[slot].shift), `plate ${slot}`).toBe(
        keyframeEnd(end),
      )
    }
  })

  it('runs one pair of keyframes in both directions, on a loop', () => {
    const forwards = shorthand('cover-drift')
    const backwards = shorthand('cover-drift-reverse')
    for (const [, , direction] of PLATE_ENDS) {
      const animation = direction === 'alternate' ? forwards : backwards
      expect(animation).toContain('cover-drift ')
      expect(animation.endsWith(direction), animation).toBe(true)
      // The whole point of the slow travel: it has to keep going for as long
      // as the pointer is on the card.
      expect(animation).toContain('infinite')
    }
    // Which also makes the two ends interchangeable as starting points, and
    // that is what lets one keyframe pair serve both plates.
    expect(backwards).toBe(forwards.replace(/alternate$/, 'alternate-reverse'))
  })

  it('pauses the drift between reveals instead of dropping it', async () => {
    for (const slot of ['a', 'b'] as const) {
      const css = await build(PLATES[slot].shift.split(/\s+/))
      expect(css, slot).toContain('animation: cover-drift')
      expect(css, slot).toContain('animation-play-state: paused')
      // One per reveal state. Dropping the animation rather than pausing it
      // is what makes a plate jump the travel it had covered the moment a
      // pointer leaves: Chrome runs no transition out of an animation that
      // has gone away, however long a `transition-transform` on the plate.
      expect(css.match(/animation-play-state: running/g), slot).toHaveLength(3)
    }
  })

  it('travels slowly enough to read as a drift rather than a transition', () => {
    const seconds = Number(
      shorthand('cover-drift').match(/\b([\d.]+)s\b/)?.[1] ?? NaN,
    )
    // A floor and a ceiling, like the grain's strength: the one-shot slide
    // this replaced took 300ms and a loop that fast reads as a twitch, while
    // one slow enough reads as nothing moving at all.
    expect(seconds).toBeGreaterThanOrEqual(3)
    expect(seconds).toBeLessThanOrEqual(10)
  })

  it('leaves none of the classes on a plate generating nothing', async () => {
    const dud: string[] = []
    for (const slot of ['a', 'b'] as const) {
      for (const candidate of PLATES[slot].shift.split(/\s+/)) {
        if (!(await build([candidate])).includes('{')) dud.push(candidate)
      }
    }
    // An `animate-*` naming a theme entry that is not there compiles to
    // nothing at all, silently, and the plate then renders exactly as it does
    // today minus every trace of the motion.
    expect(dud).toEqual([])
  })
})
