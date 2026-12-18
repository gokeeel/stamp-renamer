// SHCIL e-Stamp QR: 'ES01BG' + base64(gzip(signed envelope)). The envelope holds SHCIL's signature and one
// data block, in one of three variants (seen on 47 certificates, 19 states/UTs, 2018-2026):
//   'doc.securecode.data' -> "CODE:value" lines
//   'ods.data'            -> "CODE:value" lines
//   'ods.data'            -> base64 Java HashMap keyed by printed labels (2018: DL, JH, MH)
const DATA_BLOCK = /(doc\.securecode\.data|ods\.data)s?(\d+):/;
const LINE = /^(\d+|CERTID):(.*)$/gm;
// ponytail: code 27 seen once (PB, duty split over two certificates); meaning guessed, confirm with SHCIL/ops
const CODES: Record<string, string> = {
  CERTID: 'certificate_no', '03': 'certificate_no', '103': 'certificate_no', '04': 'issued', '06': 'purchased_by',
  '11': 'first_party', '18': 'second_party', '24': 'duty_paid_by', '28': 'stamp_duty', '27': 'linked_certificate',
};
const LABELS: Record<string, string> = {
  CERTID: 'certificate_no', 'Certificate No.': 'certificate_no', 'Certificate Issued Date': 'issued',
  'First Party': 'first_party', 'Second Party': 'second_party', 'Stamp Duty Paid By': 'duty_paid_by',
  'Stamp Duty Amount(Rs.)': 'stamp_duty', 'Purchased by': 'purchased_by', 'Account Reference': 'account_reference',
  'Unique Doc. Reference': 'unique_doc_reference', 'Property Description': 'property_description',
  'Consideration Price (Rs.)': 'consideration_price',
};

const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** String->String pairs of a Java-serialised HashMap (only what SHCIL's 2018 QR uses). */
function javaMap(b: Uint8Array): [string, string][] {
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  let i = b.findIndex((x, j) => x === 0x77 && b[j + 1] === 0x08) + 2; // block data: capacity(4) + size(4)
  const size = u32(i + 4);
  i += 8;
  const strs: string[] = [], items: string[] = [], dec = new TextDecoder();
  while (items.length < 2 * size) {
    const tag = b[i];
    if (tag === 0x74) {        // new string
      const n = u16(i + 1);
      strs.push(dec.decode(b.subarray(i + 3, i + 3 + n)));
      items.push(strs[strs.length - 1]);
      i += 3 + n;
    } else if (tag === 0x71) { // back-reference; handles 0 and 1 are the class and the map
      items.push(strs[u32(i + 1) - 0x7e0000 - 2]);
      i += 5;
    } else if (tag === 0x70) { // null
      items.push('');
      i += 1;
    } else throw new Error(`unexpected byte ${tag.toString(16)} in Java map`);
  }
  return items.flatMap((_, k) => (k % 2 ? [] : [[items[k], items[k + 1]] as [string, string]]));
}

/** SHCIL QR text -> {format, certificate_no, issued, first_party, ..., stamp_duty}. Throws if it is not one. */
export async function unwrapShcil(qr: string): Promise<Record<string, string>> {
  if (!qr.startsWith('ES01')) throw new Error('not a SHCIL e-Stamp QR');
  const raw = await gunzip(fromB64(qr.slice(6)));
  const m = DATA_BLOCK.exec(new TextDecoder('latin1').decode(raw)); // 1 char per byte: indexes are byte offsets
  if (!m) throw new Error('no data block in QR');
  const start = m.index + m[0].length;
  const body = new TextDecoder().decode(raw.subarray(start, start + Number(m[2])));
  const out: Record<string, string> = {};
  const put = (k: string, v: string) => { if (!(k in out)) out[k] = v.trim(); }; // first wins: CERTID beats 03
  if (body.startsWith('rO0AB')) { // base64 of Java serialisation magic AC ED 00 05
    out['format'] = 'ods.data/java-map';
    for (const [k, v] of javaMap(fromB64(body))) put(LABELS[k.trim()] ?? k.trim(), v);
  } else {
    out['format'] = `${m[1]}/lines`;
    for (const [, k, v] of body.matchAll(LINE)) put(CODES[k] ?? `code_${k}`, v);
  }
  return out;
}
