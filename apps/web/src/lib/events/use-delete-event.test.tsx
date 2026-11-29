// @vitest-environment jsdom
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
    expect(isEventDeleted(REF.did, REF.rkey)).toBe(true)
    expect(button.textContent).toBe('gone')
  })

  it('reports a failed write instead, and leaves the card up', async () => {
    deleteEvent.mockRejectedValue(new Error('pds unreachable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const button = mount()
    await press(button)

    expect(isEventDeleted(REF.did, REF.rkey)).toBe(false)
    expect(button.textContent).toBe(`idle:${en['eventMenu.deleteFailed']}`)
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

      expect(client.removed).toEqual([['event', REF.did, REF.rkey]])
      expect(client.invalidated).toEqual([
        { queryKey: ['events'], refetchType: 'none' },
      ])
      expect(invalidateCuratedFeeds).toHaveBeenCalledTimes(1)
    })

    it('tells them before the cards redraw', async () => {
      let markedAlready: boolean | null = null
      invalidateCuratedFeeds.mockImplementation(() => {
        markedAlready = isEventDeleted(REF.did, REF.rkey)
      })

      await press(mount())

      expect(markedAlready).toBe(false)
      expect(isEventDeleted(REF.did, REF.rkey)).toBe(true)
    })
  })
})
