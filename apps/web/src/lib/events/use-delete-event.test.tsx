// @vitest-environment jsdom
//
// The write itself: what reaches the server function, what the caller is told,
// and which caches are told about it. Driven through a harness button rather
// than the menu it lives in, because Radix's own open/close machinery is not
// what any of this is about — the menu's markup is event-card.test.tsx's.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { en } from '#/lib/i18n/messages/en'
import {
  forgetDeletedEvents,
  isEventDeleted,
  useEventDeleted,
} from '#/lib/events/deleted-events'
import type { Root } from 'react-dom/client'

const deleteEvent = vi.hoisted(() => vi.fn())
const invalidateCuratedFeeds = vi.hoisted(() => vi.fn())

// The modules the hook reaches through. The API call is stubbed rather than
// driven against a fetch: what is under test is which caches a confirmed
// delete reaches, not the request.
vi.mock('#/lib/events/api', () => ({ deleteEvent }))
vi.mock('#/lib/events/queries', () => ({
  eventDetailQuery: (ref: { did: string; rkey: string }) => ({
    queryKey: ['event', ref.did, ref.rkey],
  }),
}))
vi.mock('#/lib/curation/queries', () => ({ invalidateCuratedFeeds }))

const client = vi.hoisted(() => ({
  removed: [] as unknown[][],
  invalidated: [] as Array<{ queryKey: unknown[]; refetchType?: string }>,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    removeQueries: ({ queryKey }: { queryKey: unknown[] }) => {
      client.removed.push(queryKey)
    },
    invalidateQueries: (options: {
      queryKey: unknown[]
      refetchType?: string
    }) => {
      client.invalidated.push(options)
      return Promise.resolve()
    },
  }),
}))

const { useEventDelete } = await import('./use-delete-event')

const REF = { did: 'did:plc:author', rkey: 'show' }

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let container: HTMLElement | null = null

beforeEach(() => {
  deleteEvent.mockReset()
  deleteEvent.mockResolvedValue(undefined)
  invalidateCuratedFeeds.mockClear()
  invalidateCuratedFeeds.mockImplementation(() => {})
  // The set lives for the life of the module, which is the whole document in
  // a browser and this whole file in a run.
  forgetDeletedEvents()
  client.removed = []
  client.invalidated = []
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
})

// The hook's whole surface on one line of text, together with what the card
// around it would read — so a test reads what a viewer would see.
function Harness() {
  const { pending, error, remove } = useEventDelete(REF.did, REF.rkey)
  const gone = useEventDeleted(REF.did, REF.rkey)
  return (
    <button type="button" onClick={() => void remove()}>
      {gone ? 'gone' : pending ? 'pending' : 'idle'}
      {error ? `:${error}` : ''}
    </button>
  )
}

function mount(): HTMLButtonElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root?.render(<Harness />))
  const button = container.querySelector('button')
  if (!button) throw new Error('the harness rendered no button')
  return button
}

async function press(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.click()
  })
}

describe('useEventDelete', () => {
  it('sends the event’s own did and rkey, and marks it deleted', async () => {
    const button = mount()
    await press(button)

    expect(deleteEvent).toHaveBeenCalledWith(REF)
    // On the document, not in this hook's state: the same event is carded on
    // other feeds, and a remount of this one must not bring it back.
    expect(isEventDeleted(REF.did, REF.rkey)).toBe(true)
    expect(button.textContent).toBe('gone')
  })

  it('reports a failed write instead, and leaves the card up', async () => {
    deleteEvent.mockRejectedValue(new Error('pds unreachable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const button = mount()
    await press(button)

    // Nothing is marked gone — a card taken off the page over a failed delete
    // is the one outcome the viewer cannot undo.
    expect(isEventDeleted(REF.did, REF.rkey)).toBe(false)
    expect(button.textContent).toBe(`idle:${en['eventMenu.deleteFailed']}`)
    // And nothing is told the index lost a row it still has.
    expect(invalidateCuratedFeeds).not.toHaveBeenCalled()
    expect(client.invalidated).toEqual([])
    error.mockRestore()
  })

  it('clears the failure when the next press is tried', async () => {
    deleteEvent.mockRejectedValueOnce(new Error('pds unreachable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const button = mount()
    await press(button)
    expect(button.textContent).toContain(en['eventMenu.deleteFailed'])

    await press(button)
    expect(button.textContent).toBe('gone')
    error.mockRestore()
  })

  // One record, however many times the button is pressed: a second delete of
  // an rkey that is already gone is a write the author's PDS has to answer,
  // and the first press has already said the event is deleted.
  it('writes once however often the button is pressed', async () => {
    const button = mount()
    await press(button)
    await press(button)

    expect(deleteEvent).toHaveBeenCalledTimes(1)
  })

  it('holds a second press while the first is in flight', async () => {
    let settle = (): void => {}
    deleteEvent.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = () => resolve({ ok: true })
        }),
    )
    const button = mount()
    // Not awaited: the write is still open, which is the state being tested.
    await act(async () => {
      button.click()
    })
    expect(button.textContent).toBe('pending')

    await press(button)
    expect(deleteEvent).toHaveBeenCalledTimes(1)

    await act(async () => {
      settle()
    })
    expect(button.textContent).toBe('gone')
  })

  describe('the caches it tells', () => {
    it('drops the event’s own entry and marks the feeds stale without refetching', async () => {
      await press(mount())

      // The record no longer exists, so there is nothing to re-read into this
      // entry — a card's viewport preload may already have planted one.
      expect(client.removed).toEqual([['event', REF.did, REF.rkey]])
      // `refetchType: 'none'`: the public feed reads are cached for two
      // minutes in redis and at the edge, so a read fired on this
      // confirmation can answer with the event still in it.
      expect(client.invalidated).toEqual([
        { queryKey: ['events'], refetchType: 'none' },
      ])
      // For You, Saved, the activity log and the map are composed from the
      // index too, and that one is keyed by viewer rather than by filters.
      expect(invalidateCuratedFeeds).toHaveBeenCalledTimes(1)
    })

    it('tells them before the cards redraw', async () => {
      let markedAlready: boolean | null = null
      invalidateCuratedFeeds.mockImplementation(() => {
        markedAlready = isEventDeleted(REF.did, REF.rkey)
      })

      await press(mount())

      // Or a feed redraws from entries that still hold the event, and puts the
      // card it just took off the page back.
      expect(markedAlready).toBe(false)
      expect(isEventDeleted(REF.did, REF.rkey)).toBe(true)
    })
  })
})
