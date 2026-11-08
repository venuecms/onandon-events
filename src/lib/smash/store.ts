import { useSyncExternalStore } from 'react'

// What smash mode is doing, held in module memory and nowhere else.
//
// Deliberately not persisted: the issue asks for a reload to turn it off, and
// a module variable gets that for free — there is no storage to clear, no
// init script to run, and no way for a stale flag to greet someone with a
// shattered page they don't remember breaking. It also keeps the server out
// of it: pages here are cached publicly, so the HTML can't vary by viewer
// anyway (see lib/theme/theme.ts for the same constraint).
//
// Three phases rather than a boolean, because the mode plays music and nobody
// should be handed music they didn't ask for (VEN-1073). `confirming` is the
// warning in front of it; the click that answers the warning is also the user
// gesture a browser requires before an AudioContext will make any sound.

export type SmashPhase = 'off' | 'confirming' | 'smashing'

export interface SmashState {
  phase: SmashPhase
  // Smashing with the band left in its case, for anyone who read the warning
  // and wanted the glass without the noise.
  muted: boolean
}

// One shared object per state, because useSyncExternalStore compares
// snapshots by identity: a fresh object on every read would re-render for
// ever, and it is also what the server snapshot has to be stable for.
const OFF: SmashState = { phase: 'off', muted: false }
const CONFIRMING: SmashState = { phase: 'confirming', muted: false }
const LOUD: SmashState = { phase: 'smashing', muted: false }
const QUIET: SmashState = { phase: 'smashing', muted: true }

let state: SmashState = OFF
const listeners = new Set<() => void>()

export function smashState(): SmashState {
  return state
}

export function isSmashing(): boolean {
  return state.phase === 'smashing'
}

function moveTo(next: SmashState): void {
  // useSyncExternalStore re-reads on every notification, so announcing a
  // state that is already current would re-render the overlay for nothing.
  if (next === state) return
  state = next
  for (const listener of [...listeners]) listener()
}

// Opens the warning. Nothing is captured, and no sound is made, until it is
// answered — which is the whole point of it being a separate phase.
export function askToSmash(): void {
  // Never from inside a session. The overlay covers the menu but does not
  // make it untabbable, so the row can still be reached by keyboard — and
  // asking again would throw away the screenshot, the holes and every shard
  // lying on them to show a dialog about music that is already playing.
  if (state.phase === 'smashing') return
  moveTo(CONFIRMING)
}

// Answering the warning. Only from the warning: smash mode is not a setting
// that can be changed while it runs — SmashStageView rebuilds itself when
// `muted` changes, which would throw away the screenshot, the holes and the
// glass. Going quiet mid-session would have to stop the band rather than the
// stage, and nothing asks for that.
export function startSmashing(muted = false): void {
  if (state.phase === 'smashing') return
  moveTo(muted ? QUIET : LOUD)
}

export function stopSmashing(): void {
  moveTo(OFF)
}

export function subscribeSmash(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Always off on the server: the overlay renders nothing in the SSR HTML and
// nothing in the hydration pass that has to match it.
const offOnServer = () => OFF

export function useSmashState(): SmashState {
  return useSyncExternalStore(subscribeSmash, smashState, offOnServer)
}
