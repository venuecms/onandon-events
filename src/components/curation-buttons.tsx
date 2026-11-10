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

// Save-this-event toggle plus the shared follow-this-venue toggle for the
// event detail page. The save write and its cache invalidation live in
// useSaveToggle.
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
  // Same entry RsvpMenu reads, so the pair costs one request — and one
  // the page no longer waits on before painting (VEN-861).
  const options = viewerEventStateQuery(viewerDid, { did, rkey })
  const { data, isError } = useQuery(options)
  const curation = data?.curation

  const {
    pending,
    error,
    toggle: toggleSave,
    // What the button renders: the hook's hope while a write is in flight,
    // the shared entry's flag otherwise (VEN-1047).
    saved,
  } = useSaveToggle(did, rkey, curation?.saved ?? false, (next) =>
    patchViewerEventState(queryClient, options.queryKey, (prev) =>
      withSaved(prev, next),
    ),
  )

  // The server's answer wins over the root loader's, for the same reason as
  // in RsvpMenu: getCurrentUser can report a session whose OAuth grant is
  // already gone, and these buttons write to the viewer's repo.
  const signedIn = data?.signedIn ?? viewerDid !== null
  // Both toggles flip the state they read, so neither can act while these
  // flags aren't answers — the first read hasn't landed, or it landed
  // `degraded` and they're defaults. Either way a click on an event that is
  // already saved would re-save it and report success.
  const unresolved = signedIn && (curation === undefined || curation.degraded)
  // Of those, the ones that won't resolve on their own get an explanation;
  // a first read still in flight is just briefly inert. By construction the
  // note only ever appears beside disabled controls.
  const note =
    error ??
    (unresolved && (curation !== undefined || isError)
      ? t('discovery.savedLoadError')
      : null)

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {/* Follow first: in the frame's control row this pill sits directly
            after the "Event listed by" credit it acts on (VEN-1044). The
            follow subject is the publishing repo's DID, which since network
            discovery may be an aggregator rather than the venue itself — so
            the label never claims a specific venue name. */}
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
