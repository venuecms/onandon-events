// Debris is cut from one pristine screenshot, so already-broken areas must be
// tracked or a second click re-throws them. A grid avoids getImageData's GPU sync.

// Cells are tested by their centre, so this bounds the error near a hole's edge.
export const MASK_CELL = 4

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

  // Uncovered points are whole by default.
  isWhole(x: number, y: number): boolean {
    const col = Math.floor(x / this.cell)
    const row = Math.floor(y / this.cell)
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return true
    return this.broken[row * this.cols + col] === 0
  }

  // The whole ring, not just the cuts: the erased hole reaches past the shards.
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

// Even-odd ray cast; the ring may be concave.
function inside(ring: Array<[number, number]>, x: number, y: number): boolean {
  let within = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    // Strict on one side so a vertex level with the ray is counted once.
    if (yi > y !== yj > y && x < xi + ((y - yi) / (yj - yi)) * (xj - xi)) {
      within = !within
    }
  }
  return within
}
