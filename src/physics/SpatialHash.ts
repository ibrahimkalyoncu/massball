import type { Entity } from '../entities/Entity';

/**
 * Uniform grid over the arena, rebuilt from scratch with a counting sort.
 * It stores indices into the entity array it was built from, so rebuild it
 * after the array changes.
 */
export class SpatialHash {
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  private readonly invCell: number;
  private readonly minX: number;
  private readonly minY: number;

  /** cellStart[c]..cellStart[c+1] is the slice of `items` for cell c. */
  private readonly cellStart: Int32Array;
  private readonly cellCursor: Int32Array;
  private items: Int32Array = new Int32Array(1024);
  private cellOf: Int32Array = new Int32Array(1024);
  private count = 0;

  constructor(minX: number, minY: number, width: number, height: number, cellSize: number) {
    this.minX = minX;
    this.minY = minY;
    this.cellSize = cellSize;
    this.invCell = 1 / cellSize;
    this.cols = Math.max(1, Math.ceil(width / cellSize));
    this.rows = Math.max(1, Math.ceil(height / cellSize));
    this.cellStart = new Int32Array(this.cols * this.rows + 1);
    this.cellCursor = new Int32Array(this.cols * this.rows);
  }

  private cellX(x: number): number {
    const c = Math.floor((x - this.minX) * this.invCell);
    return c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c;
  }

  private cellY(y: number): number {
    const c = Math.floor((y - this.minY) * this.invCell);
    return c < 0 ? 0 : c >= this.rows ? this.rows - 1 : c;
  }

  build(entities: readonly Entity[]): void {
    const n = entities.length;
    if (this.items.length < n) {
      const size = Math.max(n, this.items.length * 2);
      this.items = new Int32Array(size);
      this.cellOf = new Int32Array(size);
    }
    this.count = n;
    const start = this.cellStart;
    start.fill(0);
    for (let i = 0; i < n; i++) {
      const e = entities[i];
      const c = this.cellY(e.y) * this.cols + this.cellX(e.x);
      this.cellOf[i] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < this.cols * this.rows; c++) start[c + 1] += start[c];
    const cursor = this.cellCursor;
    cursor.set(start.subarray(0, this.cols * this.rows));
    for (let i = 0; i < n; i++) {
      const c = this.cellOf[i];
      this.items[cursor[c]++] = i;
    }
  }

  get size(): number {
    return this.count;
  }

  /**
   * Puts the indices of all entities in cells that overlap the square around
   * (x, y) with half-size r into `out`, and returns how many there are.
   * The caller checks the exact distance.
   */
  query(x: number, y: number, r: number, out: number[]): number {
    out.length = 0;
    const x0 = this.cellX(x - r);
    const x1 = this.cellX(x + r);
    const y0 = this.cellY(y - r);
    const y1 = this.cellY(y + r);
    const start = this.cellStart;
    const items = this.items;
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * this.cols;
      for (let cx = x0; cx <= x1; cx++) {
        const c = row + cx;
        const end = start[c + 1];
        for (let k = start[c]; k < end; k++) out.push(items[k]);
      }
    }
    return out.length;
  }
}
