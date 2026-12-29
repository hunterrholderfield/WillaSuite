import type { RenderedImage } from "@resvg/resvg-js";

/** Windows .ico. The 256px layer is PNG, smaller ones are 32-bit BMP for older tooling. */
export function encodeIco(images: RenderedImage[]): Buffer {
  const layers = images.map((img) => (img.width >= 256 ? img.asPng() : bmp(img)));
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((img, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(img.width % 256, at);
    header.writeUInt8(img.height % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(layers[i].length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += layers[i].length;
  });
  return Buffer.concat([header, ...layers]);
}

function bmp({ width, height, pixels }: RenderedImage): Buffer {
  const maskRow = Math.ceil(width / 32) * 4;
  const buf = Buffer.alloc(40 + width * height * 4 + maskRow * height);
  buf.writeUInt32LE(40, 0);
  buf.writeInt32LE(width, 4);
  buf.writeInt32LE(height * 2, 8); // color rows plus mask rows
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = 40 + ((height - 1 - y) * width + x) * 4;
      const alpha = pixels[from + 3];
      // resvg returns premultiplied RGBA, BMP wants straight BGRA
      const straight = (c: number) => (alpha ? Math.min(255, Math.round((c * 255) / alpha)) : 0);
      buf[to] = straight(pixels[from + 2]);
      buf[to + 1] = straight(pixels[from + 1]);
      buf[to + 2] = straight(pixels[from]);
      buf[to + 3] = alpha;
    }
  }
  return buf;
}

/** macOS .icns, all layers PNG. */
export function encodeIcns(png: (px: number) => Buffer): Buffer {
  const types = [
    ["ic11", 32],
    ["ic12", 64],
    ["ic07", 128],
    ["ic13", 256],
    ["ic08", 256],
    ["ic14", 512],
    ["ic09", 512],
    ["ic10", 1024],
  ] as const;
  const chunks = types.map(([type, px]) => chunk(type, png(px)));
  return chunk("icns", Buffer.concat(chunks));
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([head, data]);
}
