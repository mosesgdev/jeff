// Is a Bereich logo an app icon? A square picture without any transparent pixel fills its tile edge to edge
// (no white plate, no margin); a logo with transparency or an SVG keeps the white tile. Read from the file
// itself, so logos uploaded before this rule are judged too.
import { inflateSync } from "node:zlib";

/** true = an opaque, square raster image (PNG or JPEG). Anything unreadable or unsure is false. */
export function isOpaqueSquare(buf: Buffer, ext: string): boolean {
  try {
    if (ext === "png") return pngOpaqueSquare(buf);
    if (ext === "jpg") return jpegSquare(buf);
  } catch {
    // A broken file is just not an app icon.
  }
  return false;
}

const square = (w: number, h: number) => w > 0 && h > 0 && Math.abs(w - h) <= Math.max(w, h) * 0.01;

function pngOpaqueSquare(buf: Buffer): boolean {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return false;
  let w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(at);
    const name = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (name === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
      if (!square(w, h)) return false;
    } else if (name === "tRNS") {
      // A colour key (grey, RGB) makes pixels transparent; a palette is opaque only if every entry is 255.
      if (type !== 3 || data.some((a) => a < 255)) return false;
    } else if (name === "IDAT") idat.push(data);
    else if (name === "IEND") break;
    at += 12 + len;
  }
  if (!w) return false;
  if (type === 0 || type === 2 || type === 3) return true; // no alpha channel
  if (type !== 4 && type !== 6) return false;
  if (interlace) return false; // rare for icons; unsure counts as not opaque
  const bytes = depth / 8;
  if (bytes !== 1 && bytes !== 2) return false;
  const channels = type === 6 ? 4 : 2;
  const bpp = channels * bytes;
  const stride = w * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  let prev = Buffer.alloc(stride);
  let cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = y * (stride + 1);
    const f = raw[row];
    for (let i = 0; i < stride; i++) {
      const x = raw[row + 1 + i];
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = x;
      if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      cur[i] = v & 255;
    }
    // The alpha sample is the last of each pixel (both bytes 255 at 16 bit).
    for (let p = bpp - bytes; p < stride; p += bpp) {
      if (cur[p] !== 255 || (bytes === 2 && cur[p + 1] !== 255)) return false;
    }
    [prev, cur] = [cur, prev];
  }
  return true;
}

function jpegSquare(buf: Buffer): boolean {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return false;
  for (let at = 2; at + 9 < buf.length; ) {
    if (buf[at] !== 0xff) return false;
    const m = buf[at + 1];
    if (m === 0xff) { at++; continue; }
    const len = buf.readUInt16BE(at + 2);
    // Start of frame (SOF0..SOF15 without DHT, JPG, DAC): height, then width.
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return square(buf.readUInt16BE(at + 7), buf.readUInt16BE(at + 5));
    }
    at += 2 + len;
  }
  return false;
}
