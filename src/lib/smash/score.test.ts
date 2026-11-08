import { describe, expect, it } from 'vitest'
import {
  BAR_SECONDS,
  BEAT_SECONDS,
  CYCLE_BARS,
  PROGRESSION,
  PUNK_BPM,
  SMASH_BASS_MIDI,
  barHits,
  barRoot,
  midiToFreq,
  powerChord,
  smashHits,
} from './score'
import type { Hit, Voice } from './score'

function voices(hits: Array<Hit>, voice: Voice) {
  return hits.filter((hit) => hit.voice === voice)
}

function times(hits: Array<Hit>, voice: Voice) {
  return voices(hits, voice).map((hit) => hit.time)
}

// Beat indices rather than seconds, so a tempo change doesn't rewrite the
// test. Rounded because the subdivisions are built by arithmetic on an
// irrational beat length, and no musical claim here turns on the tenth decimal.
function beats(hits: Array<Hit>, voice: Voice) {
  return times(hits, voice).map(
    (time) => Math.round((time / BEAT_SECONDS) * 1e6) / 1e6,
  )
}

const SOME_BARS = [0, 1, 2, 3, 4, 7, 11, 12]

describe('the punk score', () => {
  // Faster than the 196 it shipped at (VEN-1073), and bounded above by the
  // eighth-note downpicks: past about 280 the chords overlap each other and
  // the riff turns into one sustained chord.
  it('runs faster than hardcore and stops short of a drone', () => {
    expect(PUNK_BPM).toBeGreaterThan(196)
    expect(PUNK_BPM).toBeLessThanOrEqual(280)
    expect(BEAT_SECONDS).toBeCloseTo(60 / PUNK_BPM, 10)
    expect(BAR_SECONDS).toBeCloseTo(4 * BEAT_SECONDS, 10)
  })

  it('is a pure function of the bar number', () => {
    for (const bar of SOME_BARS) {
      expect(barHits(bar)).toEqual(barHits(bar))
    }
  })

  // Everything the engine schedules is placed relative to its bar's start, so
  // a hit that landed at or past BAR_SECONDS would be scheduled twice: once
  // late in its own bar, once again by the next one.
  it('keeps every hit inside its own bar', () => {
    for (const bar of SOME_BARS) {
      for (const hit of barHits(bar)) {
        expect(hit.time).toBeGreaterThanOrEqual(0)
        expect(hit.time).toBeLessThan(BAR_SECONDS)
      }
    }
  })

  it('gives every hit an audible length and a gain that cannot clip on its own', () => {
    for (const bar of SOME_BARS) {
      for (const hit of barHits(bar)) {
        expect(hit.dur).toBeGreaterThan(0)
        expect(hit.gain).toBeGreaterThan(0)
        expect(hit.gain).toBeLessThanOrEqual(1)
      }
    }
  })

  it('drives a kick on all four quarters', () => {
    expect(beats(barHits(0), 'kick')).toEqual([0, 1, 2, 3])
  })

  it('backbeats the snare on two and four', () => {
    expect(beats(barHits(0), 'snare')).toEqual([1, 3])
  })

  it('rides eighth-note hats, accenting the downbeats', () => {
    const hats = voices(barHits(0), 'hat')
    expect(beats(barHits(0), 'hat')).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5])
    // On-beat hats are louder than the ones between them.
    expect(hats[0].gain).toBeGreaterThan(hats[1].gain)
  })

  // The last bar of the cycle turns beat four into a sixteenth roll instead of
  // one backbeat, so the progression lands rather than just repeating.
  it('rolls the snare through the last beat of the cycle', () => {
    const fill = barHits(CYCLE_BARS - 1)
    expect(beats(fill, 'snare')).toEqual([1, 3, 3.25, 3.5, 3.75])
    const roll = voices(fill, 'snare').slice(1)
    for (let i = 1; i < roll.length; i++) {
      expect(roll[i].gain).toBeGreaterThan(roll[i - 1].gain)
    }
  })

  it('crashes a cymbal at the top of each cycle and nowhere else', () => {
    expect(times(barHits(0), 'crash')).toEqual([0])
    expect(times(barHits(CYCLE_BARS), 'crash')).toEqual([0])
    expect(times(barHits(1), 'crash')).toEqual([])
  })

  it('downpicks guitar and bass on every eighth', () => {
    const hits = barHits(0)
    expect(beats(hits, 'guitar')).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5])
    expect(beats(hits, 'bass')).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5])
    // Each chord has to end before the next one is picked, or the bar smears
    // into one sustained drone instead of eight separate attacks.
    for (const hit of voices(hits, 'guitar')) {
      expect(hit.dur).toBeLessThan(BEAT_SECONDS / 2)
    }
  })

  it('voices the guitar as a power chord: root, fifth, octave', () => {
    for (const hit of voices(barHits(0), 'guitar')) {
      expect(hit.freqs).toHaveLength(3)
      const [root, fifth, octave] = hit.freqs
      expect(fifth / root).toBeCloseTo(2 ** (7 / 12), 6)
      expect(octave / root).toBeCloseTo(2, 6)
    }
  })

  it('pitches guitar on the bar root and bass an octave below it', () => {
    for (const bar of SOME_BARS) {
      const hits = barHits(bar)
      const root = midiToFreq(barRoot(bar))
      expect(voices(hits, 'guitar')[0].freqs[0]).toBeCloseTo(root, 6)
      expect(voices(hits, 'bass')[0].freqs).toHaveLength(1)
      expect(voices(hits, 'bass')[0].freqs[0]).toBeCloseTo(root / 2, 6)
    }
  })

  it('cycles a four-bar progression in E', () => {
    expect(PROGRESSION).toHaveLength(CYCLE_BARS)
    // E2 A2 B2 A2 — I IV V IV, the three chords punk is built from.
    expect(PROGRESSION).toEqual([40, 45, 47, 45])
    for (let bar = 0; bar < 3 * CYCLE_BARS; bar++) {
      expect(barRoot(bar)).toBe(barRoot(bar + CYCLE_BARS))
    }
  })

  it('tunes A4 to 440 and semitones to equal temperament', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 10)
    expect(midiToFreq(81)).toBeCloseTo(880, 10)
    expect(midiToFreq(57)).toBeCloseTo(220, 10)
    expect(midiToFreq(70) / midiToFreq(69)).toBeCloseTo(2 ** (1 / 12), 10)
  })

  it('builds a power chord from any root', () => {
    expect(powerChord(40)).toEqual([
      midiToFreq(40),
      midiToFreq(47),
      midiToFreq(52),
    ])
  })
})

// What a click plays over whatever bar is already going. VEN-1073 asked for a
// cymbal crash with a bass sound, which is two hits and not the kick drum this
// used to pair the crash with.
describe('the smash hit', () => {
  it('is a cymbal and a bass note, and nothing else', () => {
    expect(smashHits().map((hit) => hit.voice)).toEqual(['crash', 'bass'])
  })

  it('lands both voices on the click, not after it', () => {
    for (const hit of smashHits()) expect(hit.time).toBe(0)
  })

  it('is a pure function', () => {
    expect(smashHits()).toEqual(smashHits())
  })

  // The cymbal has to still be ringing when the bass has gone, or the pair
  // reads as one short thud rather than as breaking glass.
  it('rings the cymbal on past the bass', () => {
    const [crash, bass] = smashHits()
    expect(crash.dur).toBeGreaterThan(2 * bass.dur)
    expect(crash.dur).toBeGreaterThan(1)
  })

  // Octave-doubled: the lower note is the weight, the upper one is the only
  // reason the pitch survives both the fuzz and the cymbal on top of it.
  it('doubles the bass an octave apart on the tonic', () => {
    const bass = smashHits()[1]
    expect(SMASH_BASS_MIDI).toEqual([PROGRESSION[0] - 12, PROGRESSION[0]])
    expect(bass.freqs).toEqual(SMASH_BASS_MIDI.map(midiToFreq))
    expect(bass.freqs[1] / bass.freqs[0]).toBeCloseTo(2, 6)
  })

  // Below the riff's own bass, which already sits an octave under the bar
  // root — a smash that shared its register would vanish into the mix.
  it('puts the low note under 50Hz, where the riff is not', () => {
    expect(smashHits()[1].freqs[0]).toBeLessThan(50)
  })

  it('hits harder than the scored bass it plays over', () => {
    const scored = barHits(0).find((hit) => hit.voice === 'bass')!
    expect(smashHits()[1].gain).toBeGreaterThan(scored.gain)
  })
})
