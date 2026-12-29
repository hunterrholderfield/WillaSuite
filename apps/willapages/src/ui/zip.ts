/** A plain ZIP without compression. PNG files are compressed already. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

export const zip = (files: { name: string; bytes: Uint8Array }[]): Uint8Array => {
  const parts: Uint8Array[] = [],
    list: Uint8Array[] = [];
  let at = 0;
  const block = (size: number, fill: (v: DataView) => void) => {
    const b = new Uint8Array(size);
    fill(new DataView(b.buffer));
    return b;
  };
  for (const f of files) {
    const name = new TextEncoder().encode(f.name),
      crc = crc32(f.bytes),
      n = f.bytes.length;
    // The fields that the local header and the directory entry have in common.
    const shared = (v: DataView, o: number) => {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x0800, true); // names are UTF-8
      v.setUint16(o + 8, 0x21, true); // 1 January 1980
      v.setUint32(o + 10, crc, true);
      v.setUint32(o + 14, n, true);
      v.setUint32(o + 18, n, true);
      v.setUint16(o + 22, name.length, true);
    };
    const head = block(30, (v) => {
      v.setUint32(0, 0x04034b50, true);
      shared(v, 4);
    });
    const from = at;
    list.push(
      block(46, (v) => {
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, 20, true);
        shared(v, 6);
        v.setUint32(42, from, true);
      }),
      name,
    );
    parts.push(head, name, f.bytes);
    at += head.length + name.length + n;
  }
  const size = list.reduce((n, b) => n + b.length, 0);
  const all = [
    ...parts,
    ...list,
    block(22, (v) => {
      v.setUint32(0, 0x06054b50, true);
      v.setUint16(8, files.length, true);
      v.setUint16(10, files.length, true);
      v.setUint32(12, size, true);
      v.setUint32(16, at, true);
    }),
  ];
  const out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const b of all) {
    out.set(b, o);
    o += b.length;
  }
  return out;
};
