import { createContext, useCallback, useContext, useState } from 'react'
import { AddEventDialog } from '#/components/add-event-dialog'
import type { ReactNode } from 'react'

/**
 * One dialog for both plus buttons, so a draft survives crossing the lg breakpoint. Open state lives here rather
 * than in RootLayout so opening it does not re-render the page (`children` is a stable element).
 */
const ComposeContext = createContext<(() => void) | null>(null)

export function ComposeProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const openCompose = useCallback(() => setOpen(true), [])
  return (
    <ComposeContext.Provider value={openCompose}>
      {children}
      <AddEventDialog open={open} onOpenChange={setOpen} />
    </ComposeContext.Provider>
  )
}

/** Null outside the provider, so a row renders no plus rather than one that does nothing. */
export function useOpenCompose(): (() => void) | null {
  return useContext(ComposeContext)
}
