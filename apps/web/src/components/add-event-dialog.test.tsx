// @vitest-environment jsdom
//
// The compose dialog is a form in a portal: what it publishes, and when the
// button that publishes it is live, cannot be read off a server render.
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
import { AddEventControl, AddEventDialog } from './add-event-dialog'
import { ComposeProvider } from './compose-provider'
import { createEvent, lookupPlaces } from '#/lib/events/functions'
import { readCover } from '#/lib/events/cover'
import type { CoverResult } from '#/lib/events/cover'
import type { GeocodedPlace } from '@onandon/events-contracts'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

// Statically imported above so the component and this file share the mocked
// module: a dynamic import inside `act` resolves after the assertions.
vi.mock('#/lib/events/functions', () => ({
  createEvent: vi.fn(),
  lookupPlaces: vi.fn(),
}))
// The re-encode is canvas work jsdom has no implementation for; what the
// dialog owns is which of its answers becomes the draft's cover.
vi.mock('#/lib/events/cover', () => ({ readCover: vi.fn() }))

const navigate = vi.fn(async () => {})
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ navigate }) }))

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  // Radix reaches for both while opening a modal; jsdom implements neither,
  // and nothing asserted here depends on them.
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  vi.mocked(createEvent).mockReset()
  vi.mocked(lookupPlaces).mockReset()
  vi.mocked(readCover).mockReset()
  navigate.mockClear()
})

const FYLKINGEN: GeocodedPlace = {
  label: 'Fylkingen, Torkel Knutssonsgatan 2, 118 25 Stockholm, Sweden',
  name: 'Fylkingen',
  latitude: '59.3157',
  longitude: '18.0506',
  street: 'Torkel Knutssonsgatan 2',
  locality: 'Stockholm',
  country: 'SE',
  postalCode: '118 25',
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

function render(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
}

function labelled(text: string): HTMLInputElement | HTMLTextAreaElement {
  const label = [...document.querySelectorAll('label')].find(
    (node) => node.textContent === text,
  )
  if (!label) throw new Error(`no field labelled ${text}`)
  const field = document.getElementById(label.htmlFor)
  if (!(
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
  )) {
    throw new Error(`${text} does not label a field`)
  }
  return field
}

// React tracks the value it last wrote, so assigning through the element's own
// setter is ignored; the prototype's is what a keystroke goes through.
function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, value)
  act(() => {
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function press(field: Element, key: string) {
  act(() => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}

function publishButton(): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find(
    (node) => node.type === 'submit',
  )
  if (!button) throw new Error('no publish button')
  return button
}

async function submit() {
  const form = document.querySelector('form')
  if (!form) throw new Error('no compose form')
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
}

// jsdom has no DataTransfer to build a FileList with, and the dialog only
// reads `files[0]`.
async function pickFile(name = 'poster.jpg') {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')
  if (!input) throw new Error('no file input')
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['bytes'], name, { type: 'image/jpeg' })],
  })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

function openDialog(onOpenChange = vi.fn()) {
  render(<AddEventDialog open onOpenChange={onOpenChange} />)
  return onOpenChange
}

function buttonSaying(text: string): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find(
    (node) => node.textContent === text,
  )
  if (!button) throw new Error(`no button saying ${text}`)
  return button
}

// Every candidate the lookup offered, as the picker lists them.
function candidates(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('ul li button')]
}

async function findPlace() {
  await act(async () => {
    buttonSaying('Find').click()
  })
}

// Through Cancel, which is the same close path as Escape and the overlay.
async function closeDialog() {
  await act(async () => {
    buttonSaying('Cancel').click()
  })
}

describe('AddEventDialog', () => {
  it('cannot publish an event with no title', () => {
    openDialog()
    expect(publishButton().disabled).toBe(true)
    type(labelled('Title'), 'Drone night')
    expect(publishButton().disabled).toBe(false)
  })

  it('commits a tag as a chip on Enter and takes it off again', () => {
    openDialog()
    const tags = labelled('Tags')
    type(tags, '#Drone')
    press(tags, 'Enter')
    expect(
      [...document.querySelectorAll('li')].map((li) => li.textContent),
    ).toEqual(['Drone'])
    expect(tags.value).toBe('')
    act(() => {
      document.querySelector<HTMLButtonElement>('li button')?.click()
    })
    expect(document.querySelectorAll('li')).toHaveLength(0)
  })

  it('publishes the basics and lands on the event that was written', async () => {
    vi.mocked(createEvent).mockResolvedValue({
      ok: true,
      event: {
        did: 'did:plc:author',
        rkey: '3kcompose',
        uri: 'at://did:plc:author/community.lexicon.calendar.event/3kcompose',
      },
    })
    const onOpenChange = openDialog()
    type(labelled('Title'), '  Drone night ')
    type(labelled('Description'), 'Four hours of it')
    type(labelled('Location'), 'Fylkingen')
    const tags = labelled('Tags')
    type(tags, 'drone')
    press(tags, 'Enter')
    await submit()

    expect(vi.mocked(createEvent).mock.calls[0]?.[0]).toEqual({
      data: {
        name: 'Drone night',
        description: 'Four hours of it',
        location: 'Fylkingen',
        place: undefined,
        startsAt: undefined,
        endsAt: undefined,
        tags: ['drone'],
        image: undefined,
      },
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(navigate).toHaveBeenCalledWith({
      to: '/events/$did/$rkey',
      params: { did: 'did:plc:author', rkey: '3kcompose' },
    })
  })

  // The file input now names the file that was just picked, so leaving the
  // previous cover in the draft would publish an image nothing on screen shows.
  it('drops the cover it had when a new pick cannot be read', async () => {
    vi.mocked(readCover).mockResolvedValueOnce({
      ok: true,
      cover: { base64: 'AQIDBA==', mimeType: 'image/jpeg' },
    })
    openDialog()
    await pickFile()
    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      'data:image/jpeg;base64,AQIDBA==',
    )

    vi.mocked(readCover).mockResolvedValueOnce({
      ok: false,
      reason: 'unreadable',
    })
    await pickFile()
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'That file could not be read as an image.',
    )
  })

  // Publishing mid-encode would publish the event without the cover, and the
  // cover would then land in the draft the publish had just reset — so the
  // next compose would open holding the last one's poster.
  it('holds the publish while a cover is still being read', async () => {
    let release: (result: CoverResult) => void = () => {}
    vi.mocked(readCover).mockReturnValueOnce(
      new Promise<CoverResult>((resolve) => {
        release = resolve
      }),
    )
    openDialog()
    type(labelled('Title'), 'Drone night')
    expect(publishButton().disabled).toBe(false)
    await pickFile()
    expect(publishButton().disabled).toBe(true)

    await act(async () => {
      release({
        ok: true,
        cover: { base64: 'AQIDBA==', mimeType: 'image/jpeg' },
      })
    })
    expect(publishButton().disabled).toBe(false)
    expect(createEvent).not.toHaveBeenCalled()
  })

  // Two picks in flight finish in whichever order the files decode, and the
  // last one the viewer chose is the one they mean.
  it('ignores a slow pick that the next one has already replaced', async () => {
    let releaseFirst: (result: CoverResult) => void = () => {}
    vi.mocked(readCover).mockReturnValueOnce(
      new Promise<CoverResult>((resolve) => {
        releaseFirst = resolve
      }),
    )
    openDialog()
    // Returns with the first pick still decoding: nothing resolves its promise
    // until the release below.
    await pickFile()
    vi.mocked(readCover).mockResolvedValueOnce({
      ok: true,
      cover: { base64: 'c2Vjb25k', mimeType: 'image/jpeg' },
    })
    await pickFile()
    await act(async () => {
      releaseFirst({
        ok: true,
        cover: { base64: 'Zmlyc3Q=', mimeType: 'image/jpeg' },
      })
    })

    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      'data:image/jpeg;base64,c2Vjb25k',
    )
  })

  // The one refusal retrying cannot fix, so it must not be told to retry.
  it('names the date when the index will not carry it', async () => {
    vi.mocked(createEvent).mockResolvedValue({
      ok: false,
      reason: 'unlistable',
    })
    const onOpenChange = openDialog()
    type(labelled('Title'), 'Drone night')
    await submit()

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'That start date is too far in the past to list here.',
    )
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  // A failed write must leave the draft where the viewer can retry it, not
  // close the dialog over the words they just typed.
  it('keeps the draft and says so when the write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(createEvent).mockRejectedValue(new Error('PDS unreachable'))
    const onOpenChange = openDialog()
    type(labelled('Title'), 'Drone night')
    await submit()

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'The event could not be published. Try again, or sign in again if it keeps failing.',
    )
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    expect(labelled('Title').value).toBe('Drone night')
  })
})

describe('the address lookup', () => {
  it('asks nothing until there is something to look up', () => {
    openDialog()
    expect(buttonSaying('Find').disabled).toBe(true)
    type(labelled('Location'), 'Fylkingen')
    expect(buttonSaying('Find').disabled).toBe(false)
  })

  it('offers what the provider answered, and pins the one picked', async () => {
    const kantine = { ...FYLKINGEN, label: 'Fylkingen Kantine, Stockholm' }
    vi.mocked(lookupPlaces).mockResolvedValue({
      ok: true,
      places: [FYLKINGEN, kantine],
    })
    openDialog()
    type(labelled('Location'), 'Fylkingen, Stockholm')
    await findPlace()

    expect(vi.mocked(lookupPlaces).mock.calls[0]?.[0]).toEqual({
      data: { query: 'Fylkingen, Stockholm' },
    })
    expect(candidates().map((node) => node.textContent)).toEqual([
      FYLKINGEN.label,
      kantine.label,
    ])

    act(() => candidates()[0].click())
    // The list has done its job, and leaving it up invites a second pick over
    // the first.
    expect(candidates()).toEqual([])
    expect(labelled('Location').value).toBe('Fylkingen')
    expect(document.body.textContent).toContain(
      `Pinned to ${FYLKINGEN.label} (59.3157, 18.0506)`,
    )
  })

  it('looks the address up on Enter rather than submitting', async () => {
    vi.mocked(lookupPlaces).mockResolvedValue({ ok: true, places: [FYLKINGEN] })
    openDialog()
    type(labelled('Title'), 'Drone night')
    const location = labelled('Location')
    type(location, 'Fylkingen')
    await act(async () => {
      location.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    expect(lookupPlaces).toHaveBeenCalledTimes(1)
    expect(createEvent).not.toHaveBeenCalled()
  })

  it('publishes the coordinate the viewer picked', async () => {
    vi.mocked(lookupPlaces).mockResolvedValue({ ok: true, places: [FYLKINGEN] })
    vi.mocked(createEvent).mockResolvedValue({
      ok: true,
      event: { did: 'did:plc:author', rkey: '3k', uri: 'at://x' },
    })
    openDialog()
    type(labelled('Title'), 'Drone night')
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    act(() => candidates()[0].click())
    await submit()

    expect(vi.mocked(createEvent).mock.calls[0]?.[0]).toMatchObject({
      data: { location: 'Fylkingen', place: FYLKINGEN },
    })
  })

  // The hazard: resolve one address, retype another over it, and the second
  // name would publish at the first one's coordinates.
  it('drops the pin when the line is typed over', async () => {
    vi.mocked(lookupPlaces).mockResolvedValue({ ok: true, places: [FYLKINGEN] })
    openDialog()
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    act(() => candidates()[0].click())
    type(labelled('Location'), 'Berghain')
    expect(document.body.textContent).not.toContain('Pinned to')
  })

  // Not a failure: the provider answered, and it knows nowhere by that name.
  it('says so when the provider knows nowhere by that name', async () => {
    vi.mocked(lookupPlaces).mockResolvedValue({ ok: true, places: [] })
    openDialog()
    type(labelled('Location'), 'qqqq')
    await findPlace()
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'No address found. Try adding the city or the country.',
    )
  })

  it('is a line to press again when the provider cannot be reached', async () => {
    vi.mocked(lookupPlaces).mockResolvedValue({
      ok: false,
      reason: 'unavailable',
    })
    openDialog()
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'The address lookup is unavailable right now. The event can still be published without it.',
    )
  })

  // The lookup is a courtesy, not a step: a failed one must not stop a viewer
  // publishing the event with the line they typed.
  it('still publishes after a lookup that failed', async () => {
    vi.mocked(lookupPlaces).mockResolvedValue({
      ok: false,
      reason: 'unavailable',
    })
    vi.mocked(createEvent).mockResolvedValue({
      ok: true,
      event: { did: 'did:plc:author', rkey: '3k', uri: 'at://x' },
    })
    openDialog()
    type(labelled('Title'), 'Drone night')
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    expect(publishButton().disabled).toBe(false)
    await submit()
    expect(vi.mocked(createEvent).mock.calls[0]?.[0]).toMatchObject({
      data: { location: 'Fylkingen', place: undefined },
    })
  })

  // Retyping is the only way to a second lookup while one runs — the button is
  // disabled — and it must also silence the one in flight, or that one answers
  // a moment later with candidates for the address just replaced.
  it('ignores an answer that lands after the line was retyped', async () => {
    let releaseFirst: (outcome: {
      ok: true
      places: GeocodedPlace[]
    }) => void = () => {}
    vi.mocked(lookupPlaces).mockReturnValueOnce(
      new Promise((resolve) => {
        releaseFirst = resolve
      }),
    )
    openDialog()
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    type(labelled('Location'), 'Berghain')
    await act(async () => {
      releaseFirst({ ok: true, places: [FYLKINGEN] })
    })
    expect(candidates()).toEqual([])
  })

  // Every end of a lookup has to silence one in flight, not only a retype:
  // closing the modal and publishing both leave something for a late answer to
  // paint candidates into.
  it.each([
    ['the modal was closed', async () => void (await closeDialog())],
    ['the event was published', async () => void (await submit())],
  ])('ignores an answer that lands after %s', async (_name, finish) => {
    vi.mocked(createEvent).mockResolvedValue({
      ok: true,
      event: { did: 'did:plc:author', rkey: '3k', uri: 'at://x' },
    })
    let releaseFirst: (outcome: {
      ok: true
      places: GeocodedPlace[]
    }) => void = () => {}
    vi.mocked(lookupPlaces).mockReturnValueOnce(
      new Promise((resolve) => {
        releaseFirst = resolve
      }),
    )
    openDialog()
    type(labelled('Title'), 'Drone night')
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    await finish()
    await act(async () => {
      releaseFirst({ ok: true, places: [FYLKINGEN] })
    })
    expect(candidates()).toEqual([])
  })

  // The obligation geocode.ts's header states, held where the requests are
  // actually made. Retyping clears the candidate list, which is what the guard
  // used to read — so a viewer correcting an address could press Find again
  // and put a second live request up at a free service.
  it('never has two requests in flight, however the line is retyped', async () => {
    let releaseFirst: (outcome: {
      ok: true
      places: GeocodedPlace[]
    }) => void = () => {}
    vi.mocked(lookupPlaces).mockReturnValueOnce(
      new Promise((resolve) => {
        releaseFirst = resolve
      }),
    )
    openDialog()
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    type(labelled('Location'), 'Berghain')
    expect(buttonSaying('Find').disabled).toBe(true)
    await findPlace()
    expect(lookupPlaces).toHaveBeenCalledTimes(1)

    // And the button comes back once that one has settled, whether or not its
    // answer was still wanted.
    await act(async () => {
      releaseFirst({ ok: true, places: [FYLKINGEN] })
    })
    expect(buttonSaying('Find').disabled).toBe(false)
    expect(candidates()).toEqual([])
  })

  // Pressing Find is asking the question again, so the previous answer and the
  // pin taken from it go: "Pinned to …" over "No address found." reads as a
  // contradiction, and publishing would ship coordinates nothing on screen
  // still claims.
  it('drops the pin it had when the question is asked again', async () => {
    vi.mocked(lookupPlaces).mockResolvedValueOnce({
      ok: true,
      places: [FYLKINGEN],
    })
    openDialog()
    type(labelled('Location'), 'Fylkingen')
    await findPlace()
    act(() => candidates()[0].click())
    expect(document.body.textContent).toContain('Pinned to')

    vi.mocked(lookupPlaces).mockResolvedValueOnce({ ok: true, places: [] })
    await findPlace()
    expect(document.body.textContent).not.toContain('Pinned to')
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'No address found. Try adding the city or the country.',
    )
  })
})

describe('the end time', () => {
  it('refuses an end with no start, where it was typed', () => {
    openDialog()
    type(labelled('Title'), 'Drone night')
    type(labelled('Ends'), '2026-12-01T23:00')
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Add a start time before the end time.',
    )
    expect(publishButton().disabled).toBe(true)
  })

  it('refuses an end before its start', () => {
    openDialog()
    type(labelled('Title'), 'Drone night')
    type(labelled('Starts'), '2026-12-01T20:00')
    type(labelled('Ends'), '2026-12-01T19:00')
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'The end time has to be after the start time.',
    )
    expect(publishButton().disabled).toBe(true)
  })

  // The commonest mistake, refused by the picker itself rather than only by
  // the message beside it.
  it('floors the end picker at the start that was chosen', () => {
    openDialog()
    type(labelled('Starts'), '2026-12-01T20:00')
    expect(labelled('Ends').getAttribute('min')).toBe('2026-12-01T20:00')
  })

  it('publishes both instants once they run the right way round', async () => {
    vi.mocked(createEvent).mockResolvedValue({
      ok: true,
      event: { did: 'did:plc:author', rkey: '3k', uri: 'at://x' },
    })
    openDialog()
    type(labelled('Title'), 'Drone night')
    type(labelled('Starts'), '2026-12-01T20:00')
    type(labelled('Ends'), '2026-12-02T02:00')
    expect(publishButton().disabled).toBe(false)
    await submit()
    expect(vi.mocked(createEvent).mock.calls[0]?.[0]).toMatchObject({
      data: {
        startsAt: new Date(2026, 11, 1, 20, 0).toISOString(),
        endsAt: new Date(2026, 11, 2, 2, 0).toISOString(),
      },
    })
  })
})

// Both nav rows render a plus and only one is reachable at a given width, so
// the dialog is the app's rather than each row's — a draft typed below lg has
// to still be there after a rotation crosses the breakpoint.
describe('ComposeProvider', () => {
  it('keeps one draft for every plus in the app', () => {
    render(
      <ComposeProvider>
        <AddEventControl className="header" />
        <AddEventControl className="bar" />
      </ComposeProvider>,
    )
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')]
    expect(buttons).toHaveLength(2)

    act(() => buttons[0].click())
    type(labelled('Title'), 'Drone night')
    // Through Cancel, the same close path as Escape and the overlay.
    act(() => buttonSaying('Cancel').click())

    // The other plus, which used to open a dialog of its own.
    act(() => {
      ;[...document.querySelectorAll<HTMLButtonElement>('button')]
        .find((node) => node.className === 'bar')
        ?.click()
    })
    expect(labelled('Title').value).toBe('Drone night')
  })
})
