import { createContext, useCallback, useContext, useState } from 'react'
import { AddEventDialog } from '#/components/add-event-dialog'
import type { ReactNode } from 'react'

/**
 * One compose dialog for the whole app, and the opener the plus buttons call.
 *
 * There are two plus buttons — the header's nav row above lg, the bottom bar's
 * cell below it — and each used to own a dialog of its own. Two dialogs are two
 * drafts: a viewer who typed half an event on a tablet, closed it, and turned
 * the device past the breakpoint opened the other one and found an empty form,
 * which is exactly what AddEventDialog's own comment promises will not happen.
 *
 * The open state lives here rather than in RootLayout so that opening the modal
 * does not re-render the page under it. `children` arrives as a prop and is the
 * same element on every render of this component, so React skips that subtree
 * when only this state changes.
 */
const ComposeContext = createContext<(() => void) | null>(null)

export function ComposeProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  // Stable, so a consumer that memoizes on it does not re-render per open.
  const openCompose = useCallback(() => setOpen(true), [])
  return (
    <ComposeContext.Provider value={openCompose}>
      {children}
      <AddEventDialog open={open} onOpenChange={setOpen} />
    </ComposeContext.Provider>
  )
}

/**
 * Open the compose dialog. Null outside the provider, which is what lets a
 * row render no plus at all rather than one that does nothing — the control is
 * signed-in only and the provider wraps the whole app, so in practice this is
 * the server render of a tree a test mounted on its own.
 */
export function useOpenCompose(): (() => void) | null {
  return useContext(ComposeContext)
}
