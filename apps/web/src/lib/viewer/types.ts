// Everything an event page shows that belongs to the viewer looking at it.
// See @onandon-events/contracts/viewer for why `rkey` is tri-state and what `degraded`
// claims — both are load-bearing on the write path.
export type {
  ViewerCuration,
  ViewerEventState,
  ViewerRsvpSelection,
} from '@onandon-events/contracts'
