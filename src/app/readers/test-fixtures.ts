// Synthetic SHCIL QR builders for tests. No real stamp data.
const enc = new TextEncoder();

export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function b64(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

const cat = (...parts: (Uint8Array | string)[]) => {
  const arrs = parts.map((p) => (typeof p === 'string' ? enc.encode(p) : p));
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let i = 0;
  for (const a of arrs) { out.set(a, i); i += a.length; }
  return out;
};

/** Envelope like the real one: signer, timestamp, binary signature, then the data block. */
export async function shcilQr(block: string, data: Uint8Array | string): Promise<string> {
  const body = typeof data === 'string' ? enc.encode(data) : data;
  const d = cat(block, `s${body.length}:`, body);
  const env = cat('d1:as5:CN=Xy1:ti1e1:s4:', new Uint8Array([0x8f, 0x02, 0xff, 0x0a]), `1:ds${d.length + 2}:d`, d, 'e');
  return 'ES01BG' + b64(await gzip(env));
}

/** Minimal Java-serialised HashMap<String,String>, same layout as the 2018 SHCIL QR. */
export function javaMap(pairs: [string, string | null][]): string {
  const parts: (Uint8Array | string)[] = [
    new Uint8Array([0xac, 0xed, 0x00, 0x05]), 'sr', new Uint8Array([0x00, 0x11]), 'java.util.HashMap...xp?@',
    new Uint8Array([0, 0, 0, 0, 0, 0x0c, 0x77, 0x08, 0, 0, 0, 0x10, 0, 0, 0, pairs.length]),
  ];
  const seen: string[] = [];
  for (const kv of pairs) for (const s of kv) {
    if (s === null) parts.push('p');
    else if (seen.includes(s)) {
      const h = 0x7e0000 + 2 + seen.indexOf(s);
      parts.push('q', new Uint8Array([h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255]));
    } else {
      seen.push(s);
      const b = enc.encode(s);
      parts.push('t', new Uint8Array([b.length >> 8, b.length & 255]), b);
    }
  }
  parts.push('x');
  return b64(cat(...parts));
}
