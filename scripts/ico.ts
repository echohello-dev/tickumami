export interface IcoImage {
  size: number
  png: Uint8Array
}

/** Builds a PNG-compressed Windows ICO container from square PNG images. */
export function buildIco(images: IcoImage[]): Buffer {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  const entries = Buffer.alloc(images.length * 16)
  let offset = 6 + entries.length
  images.forEach(({ size, png }, index) => {
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error('ICO image size must be 1..256')
    const entry = index * 16
    const dimension = size === 256 ? 0 : size
    entries.writeUInt8(dimension, entry)
    entries.writeUInt8(dimension, entry + 1)
    entries.writeUInt8(0, entry + 2)
    entries.writeUInt8(0, entry + 3)
    entries.writeUInt16LE(1, entry + 4)
    entries.writeUInt16LE(32, entry + 6)
    entries.writeUInt32LE(png.length, entry + 8)
    entries.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })

  return Buffer.concat([header, entries, ...images.map(({ png }) => Buffer.from(png))])
}
