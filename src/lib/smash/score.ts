// The music smash mode plays, as data: one bar at a time, every hit placed in
// seconds from that bar's start. Written rather than shipped as an mp3 — a
// recording of "really aggressive punk music" is someone's copyright, and this
// is a few hundred bytes instead of a megabyte on a route nobody asks for.
// The engine in audio.ts turns these into Web Audio voices.

export type Voice = 'kick' | 'snare' | 'hat' | 'crash' | 'guitar' | 'bass'

export interface Hit {
  voice: Voice
  // Seconds from the start of the bar. Always < BAR_SECONDS: the scheduler
  // places hits against their own bar's start time, so a hit at or past the
  // bar length would be scheduled again by the following bar.
  time: number
  dur: number
  // Peak gain of this voice alone, 0–1. The master bus limits the sum.
  gain: number
  // Pitched voices only; the noise voices carry none.
  freqs: Array<number>
}

// Faster than the 196 this shipped at (VEN-1073) — past hardcore and into
// thrash, which is as quick as the eighth-note downpicks below stay separate
// attacks rather than smearing into a drone. The drum envelopes are left in
// absolute seconds: a snare does not decay faster because the band sped up.
export const PUNK_BPM = 252
export const BEAT_SECONDS = 60 / PUNK_BPM
export const BAR_SECONDS = 4 * BEAT_SECONDS
const EIGHTH = BEAT_SECONDS / 2
const SIXTEENTH = BEAT_SECONDS / 4

// I–IV–V–IV in E, the three chords the genre is built from.
export const PROGRESSION = [40, 45, 47, 45]
export const CYCLE_BARS = PROGRESSION.length

export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12)
}

// Root, fifth, octave — no third, which is what makes it a power chord and
// what lets it survive this much distortion without turning to mud.
export function powerChord(root: number): Array<number> {
  return [midiToFreq(root), midiToFreq(root + 7), midiToFreq(root + 12)]
}

export function barRoot(bar: number): number {
  return PROGRESSION[bar % CYCLE_BARS]
}

// The smash itself: a cymbal crash and a bass note, played over whatever bar
// is already going. The crash used to be paired with a kick drum, which read
// as a thud and not as an impact (VEN-1073).
// Both notes are the tonic rather than the root of the bar being smashed: the
// scheduler runs half a second ahead of the speaker, so it does not know which
// chord is sounding, and E is a pedal tone under all three chords in the
// progression anyway.
export const SMASH_BASS_MIDI = [PROGRESSION[0] - 12, PROGRESSION[0]]

export function smashHits(): Array<Hit> {
  return [
    { voice: 'crash', time: 0, dur: 1.4, gain: 0.6, freqs: [] },
    {
      voice: 'bass',
      time: 0,
      dur: 0.45,
      gain: 0.95,
      freqs: SMASH_BASS_MIDI.map(midiToFreq),
    },
  ]
}

export function barHits(bar: number): Array<Hit> {
  const hits: Array<Hit> = []
  const fill = bar % CYCLE_BARS === CYCLE_BARS - 1

  if (bar % CYCLE_BARS === 0) {
    hits.push({ voice: 'crash', time: 0, dur: 1.6, gain: 0.5, freqs: [] })
  }

  // Kick on every quarter: the pulse, not a groove.
  for (let beat = 0; beat < 4; beat++) {
    hits.push({
      voice: 'kick',
      time: beat * BEAT_SECONDS,
      dur: 0.18,
      gain: 0.95,
      freqs: [],
    })
  }

  // Backbeat. On a fill bar the roll below replaces beat four's snare rather
  // than doubling it.
  for (const beat of fill ? [1] : [1, 3]) {
    hits.push({
      voice: 'snare',
      time: beat * BEAT_SECONDS,
      dur: 0.14,
      gain: 0.8,
      freqs: [],
    })
  }
  if (fill) {
    for (let i = 0; i < 4; i++) {
      hits.push({
        voice: 'snare',
        time: 3 * BEAT_SECONDS + i * SIXTEENTH,
        dur: 0.1,
        gain: 0.5 + i * 0.1,
        freqs: [],
      })
    }
  }

  const root = barRoot(bar)
  const chord = powerChord(root)
  for (let i = 0; i < 8; i++) {
    const time = i * EIGHTH
    hits.push({
      voice: 'hat',
      time,
      dur: 0.04,
      gain: i % 2 === 0 ? 0.32 : 0.2,
      freqs: [],
    })
    // Shorter than the gap to the next eighth, so eight separate downpicks
    // are heard instead of one sustained drone.
    hits.push({
      voice: 'guitar',
      time,
      dur: EIGHTH * 0.82,
      gain: 0.5,
      freqs: chord,
    })
    hits.push({
      voice: 'bass',
      time,
      dur: EIGHTH * 0.9,
      gain: 0.6,
      freqs: [midiToFreq(root - 12)],
    })
  }

  return hits
}
