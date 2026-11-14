// Everything an event page shows that belongs to the viewer looking at it.
// See @atoll/contracts/viewer for why `rkey` is tri-state and what `degraded`
// claims — both are load-bearing on the write path.
export type {
  ViewerCuration,
  ViewerEventState,
  ViewerRsvpSelection,
} from '@atoll/contracts'
