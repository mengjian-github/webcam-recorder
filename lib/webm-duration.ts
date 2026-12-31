// MediaRecorder writes a WebM without a Duration in its Segment/Info block, so
// browsers cannot report a length for the downloaded file until it is fully
// seeked. This inserts (or updates) the Duration element so a player shows the
// real clip length as soon as the file loads. Pure byte manipulation, local only.

function vintLength(buf: Uint8Array, pos: number): number {
  const first = buf[pos];
  if (!first) return 0;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && !(first & mask)) {
    mask >>= 1;
    len++;
  }
  return len > 8 ? 0 : len;
}

function readSize(buf: Uint8Array, pos: number): { len: number; value: number; unknown: boolean } {
  const len = vintLength(buf, pos);
  if (!len) return { len: 0, value: 0, unknown: true };
  const first = buf[pos] & (0xff >> len);
  let value = first;
  let allOnes = first === 0xff >> len;
  for (let i = 1; i < len; i++) {
    const byte = buf[pos + i];
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { len, value, unknown: allOnes };
}

function matches(buf: Uint8Array, pos: number, len: number, id: number[]): boolean {
  if (len !== id.length) return false;
  for (let i = 0; i < len; i++) if (buf[pos + i] !== id[i]) return false;
  return true;
}

function encodeSize(value: number): Uint8Array {
  for (let len = 1; len <= 8; len++) {
    const max = Math.pow(2, 7 * len) - 2;
    if (value <= max) {
      const out = new Uint8Array(len);
      let v = value;
      for (let i = len - 1; i >= 0; i--) {
        out[i] = v % 256;
        v = Math.floor(v / 256);
      }
      out[0] |= 0x80 >> (len - 1);
      return out;
    }
  }
  return new Uint8Array([0]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Return the same WebM blob with its real duration written into Segment/Info. */
export async function withWebmDuration(blob: Blob, durationSeconds: number): Promise<Blob> {
  try {
    if (!/webm/i.test(blob.type) || !(durationSeconds > 0)) return blob;
    const buf = new Uint8Array(await blob.arrayBuffer());
    // Skip the EBML header element.
    let pos = 0;
    const ebmlIdLen = vintLength(buf, pos);
    if (!ebmlIdLen) return blob;
    pos += ebmlIdLen;
    const ebmlSize = readSize(buf, pos);
    pos += ebmlSize.len + ebmlSize.value;
    // Segment element.
    const segIdLen = vintLength(buf, pos);
    if (!segIdLen) return blob;
    pos += segIdLen;
    const segSizePos = pos;
    const segSize = readSize(buf, pos);
    pos += segSize.len;
    const segEnd = segSize.unknown ? buf.length : Math.min(buf.length, pos + segSize.value);
    let p = pos;
    while (p < segEnd) {
      const idStart = p;
      const idLen = vintLength(buf, p);
      if (!idLen) break;
      p += idLen;
      const size = readSize(buf, p);
      if (!size.len) break;
      p += size.len;
      const dataStart = p;
      const dataEnd = size.unknown ? segEnd : Math.min(segEnd, dataStart + size.value);
      if (matches(buf, idStart, idLen, [0x15, 0x49, 0xa9, 0x66])) {
        // Info element: read TimecodeScale and look for Duration.
        let c = dataStart;
        let timecodeScale = 1000000; // nanoseconds per tick (default 1 ms)
        let durPos = -1;
        let durLen = 0;
        while (c < dataEnd) {
          const cidLen = vintLength(buf, c);
          if (!cidLen) break;
          const cidStart = c;
          c += cidLen;
          const cSize = readSize(buf, c);
          if (!cSize.len) break;
          c += cSize.len;
          if (matches(buf, cidStart, cidLen, [0x2a, 0xd7, 0xb1])) {
            let scale = 0;
            for (let i = 0; i < cSize.value && i < 8; i++) scale = scale * 256 + buf[c + i];
            if (scale > 0) timecodeScale = scale;
          }
          if (matches(buf, cidStart, cidLen, [0x44, 0x89])) {
            durPos = c;
            durLen = cSize.value;
          }
          c += cSize.value;
        }
        const units = (durationSeconds * 1e9) / timecodeScale;
        if (durPos >= 0) {
          if (durLen !== 8 && durLen !== 4) return blob;
          const out = buf.slice();
          const view = new DataView(out.buffer);
          if (durLen === 8) view.setFloat64(durPos, units);
          else view.setFloat32(durPos, units);
          return new Blob([out], { type: blob.type });
        }
        const durEl = new Uint8Array(11);
        durEl.set([0x44, 0x89, 0x88], 0);
        new DataView(durEl.buffer).setFloat64(3, units);
        const infoData = buf.subarray(dataStart, dataEnd);
        const newInfoData = new Uint8Array(infoData.length + durEl.length);
        newInfoData.set(infoData, 0);
        newInfoData.set(durEl, infoData.length);
        const newSize = encodeSize(newInfoData.length);
        const header = new Uint8Array(idLen + newSize.length);
        header.set(buf.subarray(idStart, idStart + idLen), 0);
        header.set(newSize, idLen);
        const delta = header.length + newInfoData.length - (dataEnd - idStart);
        const parts = [buf.subarray(0, idStart), header, newInfoData, buf.subarray(dataEnd)];
        if (!segSize.unknown) {
          const newSegSize = encodeSize(segSize.value + delta);
          if (newSegSize.length === segSize.len) {
            const out = concat(parts);
            out.set(newSegSize, segSizePos);
            return new Blob([out.buffer as ArrayBuffer], { type: blob.type });
          }
        }
        return new Blob(parts, { type: blob.type });
      }
      if (size.unknown) break;
      p = dataEnd;
    }
  } catch {
    // Leave the original file untouched if anything is unexpected.
  }
  return blob;
}
