// @vitest-environment jsdom
//
// The two capture helpers that read the live document. The rasterisation
// itself can't be tested here — jsdom has no canvas and no layout — so what
// is pinned is the decisions made before and around it, which is where the
// bugs that ruin a screenshot live.
import { afterEach, describe, expect, it } from 'vitest'
import { SMASH_MARKER, captureFilter, pageBackground } from './capture'

afterEach(() => {
  document.body.innerHTML = ''
  document.body.removeAttribute('style')
  document.documentElement.removeAttribute('style')
})

function el(html: string): Element {
  document.body.innerHTML = html
  const node = document.body.firstElementChild
  if (!node) throw new Error('no element in ' + html)
  return node
}

describe('captureFilter', () => {
  // The one it must get right: the overlay is mounted when the screenshot is
  // taken, so without this the page photographs its own blank canvas.
  it('leaves the smash overlay out of the screenshot', () => {
    expect(captureFilter(el(`<div ${SMASH_MARKER}=""></div>`))).toBe(false)
    expect(captureFilter(el(`<div ${SMASH_MARKER}="stage"></div>`))).toBe(false)
  })

  it('keeps the page', () => {
    for (const html of [
      '<main><h1>Tonight</h1></main>',
      '<img src="/poster.jpg" alt="">',
      '<header class="sticky"></header>',
    ]) {
      expect(captureFilter(el(html))).toBe(true)
    }
  })

  it('drops scripts, which have nothing to show', () => {
    expect(captureFilter(el('<script>void 0</script>'))).toBe(false)
    expect(captureFilter(el('<noscript>no</noscript>'))).toBe(false)
  })

  it('keeps the nodes it cannot inspect', () => {
    expect(captureFilter(document.createTextNode('Tonight'))).toBe(true)
    expect(captureFilter(document.createComment('why'))).toBe(true)
  })

  it('keeps style and link elements, which carry the whole look', () => {
    expect(captureFilter(el('<style>body{color:red}</style>'))).toBe(true)
    expect(captureFilter(el('<link rel="stylesheet" href="/a.css">'))).toBe(
      true,
    )
  })
})

describe('pageBackground', () => {
  it('uses the colour the body actually paints', () => {
    document.body.style.backgroundColor = 'rgb(20, 20, 18)'
    expect(pageBackground(document.documentElement, document.body)).toBe(
      'rgb(20, 20, 18)',
    )
  })

  // A body that paints nothing would leave the screenshot transparent, and
  // every transparent area would then read as a hole something flew out of.
  it('falls back to the theme token when the body paints nothing', () => {
    document.documentElement.style.setProperty('--background', '#fafafa')
    expect(pageBackground(document.documentElement, document.body)).toBe(
      '#fafafa',
    )
  })

  it('always answers with something that paints', () => {
    const answer = pageBackground(document.documentElement, document.body)
    expect(answer).not.toBe('')
    expect(answer).not.toBe('transparent')
  })
})
