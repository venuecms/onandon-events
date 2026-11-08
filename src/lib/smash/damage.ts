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
}
