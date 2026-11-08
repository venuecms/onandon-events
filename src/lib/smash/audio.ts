import { BAR_SECONDS, barHits } from './score'
import type { Hit } from './score'

// The band. Web Audio playing score.ts — synthesised rather than streamed,
// because an mp3 of real punk is someone's copyright and this costs no bytes
// on a page nobody loads smash mode from.

// How far ahead of the clock bars are scheduled, and how often the scheduler
// wakes to top that up. Scheduling ahead is the only way to get sample-accurate
// timing out of a setInterval that the main thread can stall at any moment.
const LOOKAHEAD = 0.5
const TICK_MS = 120
// Leaves room for the clipping that this many voices at once would otherwise
// cause; the compressor behind it catches the rest.
const MASTER_GAIN = 0.22
const DISTORTION = 160
const NOISE_SECONDS = 2

// Soft-clip, the classic waveshaper curve. amount 0 is a straight wire; the
// higher it goes the more a quiet sample is lifted towards full scale, which
// is what turns a sawtooth into a guitar.
// The buffer parameter is explicit because WaveShaperNode.curve will not take
// a Float32Array that might be backed by a SharedArrayBuffer.
export function makeDistortionCurve(
  amount: number,
  samples = 1024,
): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(samples)
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x))
  }
  return curve
}

// White noise, in place. The drums are all shaped noise, and one buffer
// played from a different offset each time is cheaper than generating one per
// hit — and indistinguishable at this tempo.
export function fillNoise(
  channel: Float32Array,
  random: () => number = Math.random,
): Float32Array {
  for (let i = 0; i < channel.length; i++) channel[i] = random() * 2 - 1
  return channel
}

// Whether this browser can play any of it at all. Smash mode stays usable
// without sound rather than refusing to start.
export function canPlayAudio(): boolean {
  return typeof window !== 'undefined' && 'AudioContext' in window
}

export class PunkBand {
  private ctx: AudioContext | null = null
  private bus: GainNode | null = null
  private noise: AudioBuffer | null = null
  private curve: Float32Array<ArrayBuffer> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private bar = 0
  // When the next unscheduled bar starts, on the context clock.
  private nextBarAt = 0

  // Must be called from a user gesture, or the context starts suspended and
  // every note is scheduled into silence.
  start(): void {
    if (this.ctx || !canPlayAudio()) return
    const ctx = new AudioContext()
    this.ctx = ctx

    const bus = ctx.createGain()
    bus.gain.value = 0
    // Five voices at full tilt will ask for more headroom than there is. A
    // limiter is what a real mix would do about it, and it tightens the
    // drums too.
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -10
    limiter.ratio.value = 12
    limiter.attack.value = 0.003
    limiter.release.value = 0.12
    bus.connect(limiter).connect(ctx.destination)
    // Fades in over the first bar instead of slamming on mid-sample, which
    // reads as a click.
    bus.gain.linearRampToValueAtTime(MASTER_GAIN, ctx.currentTime + 0.4)
    this.bus = bus

    this.noise = ctx.createBuffer(
      1,
      Math.ceil(ctx.sampleRate * NOISE_SECONDS),
      ctx.sampleRate,
    )
    fillNoise(this.noise.getChannelData(0))
    this.curve = makeDistortionCurve(DISTORTION)

    this.nextBarAt = ctx.currentTime + 0.08
    this.pump()
    this.timer = setInterval(() => this.pump(), TICK_MS)
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    const { ctx, bus } = this
    if (!ctx || !bus) return
    this.ctx = null
    this.bus = null
    this.noise = null
    this.curve = null
    // Ramp down before closing, or whatever was mid-note ends in a click.
    const end = ctx.currentTime + 0.25
    bus.gain.cancelScheduledValues(ctx.currentTime)
    bus.gain.setValueAtTime(bus.gain.value, ctx.currentTime)
    bus.gain.linearRampToValueAtTime(0, end)
    setTimeout(() => void ctx.close().catch(() => {}), 400)
  }

  // A hit the music didn't plan: one per smash, on top of whatever is playing.
  crash(): void {
    const { ctx } = this
    if (!ctx) return
    this.play(
      { voice: 'crash', time: 0, dur: 1.1, gain: 0.55, freqs: [] },
      ctx.currentTime,
    )
    this.play(
      { voice: 'kick', time: 0, dur: 0.26, gain: 1, freqs: [] },
      ctx.currentTime,
    )
  }

  private pump(): void {
    const { ctx } = this
    if (!ctx) return
    // The gesture that started the context can still leave it suspended on
    // some engines; resuming is free when it isn't.
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    while (this.nextBarAt < ctx.currentTime + LOOKAHEAD) {
      const barAt = this.nextBarAt
      for (const hit of barHits(this.bar)) this.play(hit, barAt + hit.time)
      this.bar++
      this.nextBarAt = barAt + BAR_SECONDS
    }
  }

  // One envelope shape for every voice: near-instant attack, exponential
  // decay to silence. Punk has no swells in it.
  private envelope(at: number, dur: number, peak: number): GainNode {
    const ctx = this.ctx!
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.004)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    return gain
  }

  private noiseSource(at: number, dur: number): AudioBufferSourceNode {
    const ctx = this.ctx!
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    // A different slice per hit, so repeated snares aren't audibly identical.
    source.loop = true
    source.start(at, Math.random() * (NOISE_SECONDS - 0.1))
    source.stop(at + dur + 0.02)
    return source
  }

  private play(hit: Hit, at: number): void {
    const ctx = this.ctx
    const bus = this.bus
    if (!ctx || !bus || at < ctx.currentTime - 0.1) return
    const env = this.envelope(at, hit.dur, hit.gain)
    env.connect(bus)

    switch (hit.voice) {
      case 'kick': {
        // A pitch drop is the whole sound: the click of the beater and the
        // thump of the head are the same oscillator falling fast.
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(150, at)
        osc.frequency.exponentialRampToValueAtTime(44, at + hit.dur * 0.7)
        osc.connect(env)
        osc.start(at)
        osc.stop(at + hit.dur + 0.02)
        break
      }
      case 'snare': {
        const band = ctx.createBiquadFilter()
        band.type = 'bandpass'
        band.frequency.value = 1900
        band.Q.value = 0.7
        band.connect(env)
        this.noiseSource(at, hit.dur).connect(band)
        // The body under the rattle, or it reads as a burst of static.
        const body = ctx.createOscillator()
        body.type = 'triangle'
        body.frequency.setValueAtTime(210, at)
        body.frequency.exponentialRampToValueAtTime(130, at + hit.dur)
        const bodyEnv = this.envelope(at, hit.dur * 0.5, hit.gain * 0.5)
        bodyEnv.connect(bus)
        body.connect(bodyEnv)
        body.start(at)
        body.stop(at + hit.dur + 0.02)
        break
      }
      case 'hat': {
        const high = ctx.createBiquadFilter()
        high.type = 'highpass'
        high.frequency.value = 8200
        high.connect(env)
        this.noiseSource(at, hit.dur).connect(high)
        break
      }
      case 'crash': {
        const high = ctx.createBiquadFilter()
        high.type = 'highpass'
        high.frequency.value = 4200
        high.connect(env)
        this.noiseSource(at, hit.dur).connect(high)
        break
      }
      case 'guitar': {
        const shaper = ctx.createWaveShaper()
        shaper.curve = this.curve
        shaper.oversample = '4x'
        // The cabinet: distortion on its own is all fizz, and the speaker is
        // what makes it sound like a guitar amp rather than a broken radio.
        const cab = ctx.createBiquadFilter()
        cab.type = 'lowpass'
        cab.frequency.value = 3200
        const body = ctx.createBiquadFilter()
        body.type = 'highpass'
        body.frequency.value = 150
        shaper.connect(cab).connect(body).connect(env)
        for (const freq of hit.freqs) {
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.frequency.value = freq
          // Slightly out of tune with itself, like two tracks double-picked.
          osc.detune.value = (Math.random() - 0.5) * 18
          osc.connect(shaper)
          osc.start(at)
          osc.stop(at + hit.dur + 0.02)
        }
        break
      }
      case 'bass': {
        const low = ctx.createBiquadFilter()
        low.type = 'lowpass'
        low.frequency.value = 420
        low.connect(env)
        for (const freq of hit.freqs) {
          const osc = ctx.createOscillator()
          osc.type = 'square'
          osc.frequency.value = freq
          osc.connect(low)
          osc.start(at)
          osc.stop(at + hit.dur + 0.02)
        }
        break
      }
    }
  }
}
