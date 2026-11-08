// What of the page is still whole.
//
// Smash mode cuts every piece of debris out of one pristine screenshot, so
// without a record of what has already come off, a second click in the same
// place would throw a second copy of pixels that are already lying on the
// floor. That was survivable while debris faded out; now that it stays where
// it lands (VEN-1073), so would the duplicate.
//
// A coarse grid of flags rather than reading the damaged canvas back:
// getImageData would answer exactly the same question and pay for a GPU sync
// on every click to do it.

// Finer than the smallest tile the page is ever cut into, so two neighbouring
// tiles never share a cell. See the test that pins this against SMASH_GRID.
export const MASK_CELL = 8

export class DamageMask {
  private readonly cols: number
  private readonly rows: number
  private readonly broken: Uint8Array

  constructor(
    width: number,
    height: number,
    private readonly cell: number = MASK_CELL,
  ) {
    this.cols = Math.max(1, Math.ceil(width / cell))
    this.rows = Math.max(1, Math.ceil(height / cell))
    this.broken = new Uint8Array(this.cols * this.rows)
  }

  // Whether the page has never been broken at this point. Somewhere there is
  // no cell for is whole by default: nothing has been recorded about it, and
  // the caller clamps its own cuts to the screenshot regardless.
  isWhole(x: number, y: number): boolean {
    const col = Math.floor(x / this.cell)
    const row = Math.floor(y / this.cell)
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return true
    return this.broken[row * this.cols + col] === 0
  }

  // Marks every cell the rect touches, rounded outward: a tile that only
  // clipped a cell still took pixels out of it.
  breakRect(x: number, y: number, w: number, h: number): void {
    const firstCol = Math.max(0, Math.floor(x / this.cell))
    const lastCol = Math.min(this.cols - 1, Math.ceil((x + w) / this.cell) - 1)
    const firstRow = Math.max(0, Math.floor(y / this.cell))
    const lastRow = Math.min(this.rows - 1, Math.ceil((y + h) / this.cell) - 1)
    // A rect entirely off the page leaves last < first and marks nothing.
    for (let row = firstRow; row <= lastRow; row++) {
      const offset = row * this.cols
      for (let col = firstCol; col <= lastCol; col++)
        this.broken[offset + col] = 1
    }
  }

  // Marks everything inside a ring. The hole erased from the page reaches
  // further out than the shards it replaces do — it has to, or their own
  // pixels are left around the rim — and that difference is page that is
  // gone without anything having been cut from it. Recording only the cuts
  // left it looking whole, so a later overlapping click would cut it and
  // throw shards of pixels that are already not there.
  //
  // By cell centre rather than by coverage: at a cell this fine the half
  // cell either way is under the hole's own raggedness.
  breakRing(ring: Array<[number, number]>): void {
    if (ring.length < 3) return
    const xs = ring.map(([x]) => x)
    const ys = ring.map(([, y]) => y)
    const firstCol = Math.max(0, Math.floor(Math.min(...xs) / this.cell))
    const lastCol = Math.min(
      this.cols - 1,
      Math.floor(Math.max(...xs) / this.cell),
    )
    const firstRow = Math.max(0, Math.floor(Math.min(...ys) / this.cell))
    const lastRow = Math.min(
      this.rows - 1,
      Math.floor(Math.max(...ys) / this.cell),
    )

    for (let row = firstRow; row <= lastRow; row++) {
      const cy = (row + 0.5) * this.cell
      const offset = row * this.cols
      for (let col = firstCol; col <= lastCol; col++) {
        const cx = (col + 0.5) * this.cell
        if (inside(ring, cx, cy)) this.broken[offset + col] = 1
      }
    }
  }
}

// Even-odd ray cast: count the edges a ray to the right crosses. The ring is
// ragged and so not always convex, which rules out the cheaper tests.
function inside(ring: Array<[number, number]>, x: number, y: number): boolean {
  let within = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    // Strictly one above and one below, so a vertex exactly level with the
    // ray is counted by one of its two edges and not by both.
    if (yi > y !== yj > y && x < xi + ((y - yi) / (yj - yi)) * (xj - xi)) {
      within = !within
    }
  }
  return within
}
