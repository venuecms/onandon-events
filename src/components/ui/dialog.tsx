import { Dialog as DialogPrimitive } from 'radix-ui'
import { cn } from '#/lib/utils'
import type * as React from 'react'

// The app's first modal (VEN-1063). Kept to the parts that dialog actually
// needs — no Trigger, because the one in the tree is opened from an effect
// and a click handler rather than by a button beside it — and named the
// shadcn way so a second modal finds it here instead of growing its own.
//
// Radix brings what a hand-rolled overlay would have to get right: the focus
// trap, the aria wiring between content and its title, Escape, and the scroll
// lock. Through DialogPrimitive, like every other primitive in this folder.

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50"
      />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          // Centred by translate rather than flex, so the overlay above can
          // stay a plain fixed sheet and the content keeps its own stacking
          // context for the focus ring.
          //
          // `max-h` is unbreakpointed, and has to be: the viewport this
          // guards against is a short phone in landscape — 320px tall — which
          // is below `sm`, so a `sm:max-h` would be absent exactly where it
          // is needed and leave the buttons off both edges of a box nothing
          // can scroll.
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto border bg-card p-6 shadow-md outline-hidden',
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('font-display text-lg font-semibold', className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  )
}

export { Dialog, DialogContent, DialogDescription, DialogTitle }
