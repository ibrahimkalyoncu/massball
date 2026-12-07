/** Little-endian binary writer that grows as needed. */
export class ByteWriter {
  private buf: ArrayBuffer;
  private view: DataView;
  private bytes: Uint8Array;
  pos = 0;

  constructor(size = 4096) {
    this.buf = new ArrayBuffer(size);
    this.view = new DataView(this.buf);
    this.bytes = new Uint8Array(this.buf);
  }

  reset(): void {
    this.pos = 0;
  }

  private ensure(n: number): void {
    if (this.pos + n <= this.buf.byteLength) return;
    let size = this.buf.byteLength * 2;
    while (size < this.pos + n) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(this.bytes.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next);
    this.bytes = new Uint8Array(next);
  }

  u8(v: number): void {
    this.ensure(1);
    this.view.setUint8(this.pos, clamp(Math.round(v), 0, 0xff));
    this.pos += 1;
  }

  i8(v: number): void {
    this.ensure(1);
    this.view.setInt8(this.pos, clamp(Math.round(v), -0x80, 0x7f));
    this.pos += 1;
  }

  u16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.pos, clamp(Math.round(v), 0, 0xffff), true);
    this.pos += 2;
  }

  i16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.pos, clamp(Math.round(v), -0x8000, 0x7fff), true);
    this.pos += 2;
  }

  u32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
  }

  f32(v: number): void {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
  }

  /** Writes a u16 at an earlier position (a count that is known only at the end). */
  patchU16(at: number, v: number): void {
    this.view.setUint16(at, clamp(v, 0, 0xffff), true);
  }

  /** Appends the content of another writer. */
  append(other: ByteWriter): void {
    this.ensure(other.pos);
    this.bytes.set(other.bytes.subarray(0, other.pos), this.pos);
    this.pos += other.pos;
  }

  /** A copy of the written bytes. */
  toArrayBuffer(): ArrayBuffer {
    return this.buf.slice(0, this.pos);
  }
}

/** Little-endian binary reader. It throws a RangeError past the end. */
export class ByteReader {
  private readonly view: DataView;
  pos = 0;

  constructor(buf: ArrayBuffer) {
    this.view = new DataView(buf);
  }

  get remaining(): number {
    return this.view.byteLength - this.pos;
  }

  u8(): number {
    const v = this.view.getUint8(this.pos);
    this.pos += 1;
    return v;
  }

  i8(): number {
    const v = this.view.getInt8(this.pos);
    this.pos += 1;
    return v;
  }

  u16(): number {
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  i16(): number {
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32(): number {
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f32(): number {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
