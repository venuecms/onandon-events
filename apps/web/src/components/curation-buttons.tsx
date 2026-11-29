import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { FollowVenueControl } from '#/components/venue-actions'
import { useSaveToggle } from '#/lib/curation/use-save-toggle'
import { useTranslate } from '#/lib/i18n/context'
import {
  patchViewerEventState,
  viewerEventStateQuery,
} from '#/lib/viewer/queries'
import { withFollowing, withSaved } from '#/lib/viewer/state'

export function CurationButtons({
  did,
  rkey,
  viewerDid,
}: {
  did: string
  rkey: string
  viewerDid: string | null
}) {
  const t = useTranslate()
  const queryClient = useQueryClient()
  // Same entry RsvpMenu reads, so the pair costs one request.
  const options = viewerEventStateQuery(viewerDid, { did, rkey })
  const { data, isError } = useQuery(options)
  const curation = data?.curation

  const {
    pending,
    error,
    toggle: toggleSave,
    // The hook's hope while a write is in flight, the shared entry's flag otherwise.
    saved,
  } = useSaveToggle(did, rkey, curation?.saved ?? false, (next) =>
    patchViewerEventState(queryClient, options.queryKey, (prev) =>
      withSaved(prev, next),
    ),
  )

  // The server's answer wins: getCurrentUser can report a session whose OAuth grant is gone.
  const signedIn = data?.signedIn ?? viewerDid !== null
  // Both toggles flip what they read, so neither acts while the flags are pending or degraded defaults:
  // a click on an already-saved event would re-save it and report success.
  const unresolved = signedIn && (curation === undefined || curation.degraded)
  const note =
    error ??
    (unresolved && (curation !== undefined || isError)
      ? t('discovery.savedLoadError')
      : null)

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {/* The follow subject is the publishing repo's DID, possibly an aggregator, so the label never names a venue. */}
        <FollowVenueControl
          did={did}
          signedIn={signedIn}
          following={curation?.following ?? false}
          unresolved={unresolved}
          onFollowingChange={(following) =>
            patchViewerEventState(queryClient, options.queryKey, (prev) =>
              withFollowing(prev, following),
            )
          }
          hint={null}
          pill
        />
        <Button
          size="pill"
          variant={saved ? 'default' : 'outline'}
          disabled={!signedIn || unresolved || pending}
          aria-pressed={saved}
          onClick={toggleSave}
        >
          <Bookmark
            className={saved ? 'size-4 fill-current' : 'size-4'}
            aria-hidden
          />
          {saved ? t('curation.saved') : t('curation.save')}
        </Button>
        {!signedIn ? (
          <span className="text-sm text-muted-foreground">
            {t('discovery.signInToCurate')}
          </span>
        ) : null}
      </div>
      {note ? <span className="text-sm text-destructive">{note}</span> : null}
    </div>
  )
}
