// The QA Crew icon, drawn in code so no image files need to be kept in the repository: a rounded square in the QA
// page's accent colour with a white tick. Written as .ico (Windows shortcut) and .icns (macOS app), both of which
// can hold PNG images.
const zlib = require('zlib');

const ACCENT = [180, 71, 15]; // --accent of the QA page (#b4470f)

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Distance from point p to the segment a–b. */
function toSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** One RGBA pixel of the icon at (x, y) in a size×size image, with soft edges. */
function pixel(x, y, size) {
  const u = (x + 0.5) / size;
  const v = (y + 0.5) / size;
  // Rounded square with a margin, like system app icons.
  const margin = 0.06;
  const radius = 0.2;
  const qx = Math.max(Math.abs(u - 0.5) - (0.5 - margin - radius), 0);
  const qy = Math.max(Math.abs(v - 0.5) - (0.5 - margin - radius), 0);
  const edge = Math.hypot(qx, qy) - radius;
  const inside = Math.max(0, Math.min(1, 0.5 - edge * size));
  if (inside === 0) return [0, 0, 0, 0];
  // A slightly lighter top for depth.
  const light = 1 + (0.5 - v) * 0.25;
  const base = ACCENT.map((channel) => Math.min(255, Math.round(channel * light)));
  const tick = Math.min(toSegment(u, v, [0.29, 0.52], [0.44, 0.67]), toSegment(u, v, [0.44, 0.67], [0.72, 0.37]));
  const white = Math.max(0, Math.min(1, (0.055 - tick) * size + 0.5));
  const color = base.map((channel) => Math.round(channel + (255 - channel) * white));
  return [...color, Math.round(255 * inside)];
}

/** A size×size PNG of the icon. */
function png(size) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    rows[row] = 0; // no filter
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = pixel(x, y, size);
      rows.writeUInt32BE(((r << 24) | (g << 16) | (b << 8) | a) >>> 0, row + 1 + x * 4);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** A Windows .ico with PNG images (Windows Vista and later). */
function ico(sizes = [256, 48, 32, 16]) {
  const images = sizes.map(png);
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const entry = 6 + index * 16;
    header[entry] = sizes[index] >= 256 ? 0 : sizes[index];
    header[entry + 1] = sizes[index] >= 256 ? 0 : sizes[index];
    header.writeUInt16LE(1, entry + 4); // planes
    header.writeUInt16LE(32, entry + 6); // bits per pixel
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  return Buffer.concat([header, ...images]);
}

/** A macOS .icns with PNG images: ic07 is 128×128, ic08 256×256, ic09 512×512. */
function icns() {
  const parts = [
    ['ic07', png(128)],
    ['ic08', png(256)],
    ['ic09', png(512)],
  ].map(([type, data]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

module.exports = { png, ico, icns, crc32 };
