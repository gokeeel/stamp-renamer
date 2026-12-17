// THE pattern table: one row per stamp-issuing system. No per-state code.
// A new SHCIL state needs nothing; a new issuing system is one new row.

export type NumberType = 'Certificate No.' | 'Receipt No.';
export type Source = 'Text' | 'OCR text' | 'QR' | 'Code 128' | 'Code 39';

/** One piece of text found on a page. `fields` is set when a SHCIL QR was already unwrapped. */
export interface Gathered { text: string; from: Source; fields?: Record<string, string> }
export interface Found { number: string; state: string; fields: Record<string, string> }
export interface System { name: string; numberType: NumberType; find(g: Gathered): Found[] }

const SHCIL_NO = /IN-([A-Z]{2})\d{14}[A-Z]/g;
const firstNumber = (s = '') => (/^\s*([\d,]+)/.exec(s)?.[1] ?? '').replace(/,/g, ''); // "1,30,00,000" / "100\n (One…)"
const label = (text: string, name: string, value = '([^\\n]+)') =>
  new RegExp(`${name}\\s*:?\\s*${value}`).exec(text)?.[1]?.trim() ?? '';

export const SYSTEMS: System[] = [
  {
    name: 'SHCIL e-Stamp', numberType: 'Certificate No.',
    find: ({ text, fields }) => {
      if (fields) {
        const n = fields['certificate_no'] ?? '';
        const m = /^IN-([A-Z]{2})\d{14}[A-Z]$/.exec(n);
        return m ? [{ number: n, state: m[1], fields: { ...fields, stamp_duty: firstNumber(fields['stamp_duty']) } }] : [];
      }
      return [...text.matchAll(SHCIL_NO)].map((m) => ({ number: m[0], state: m[1], fields: {} }));
    },
  },
  {
    name: 'Kerala Treasury', numberType: 'Certificate No.',
    find: ({ text }) => {
      if (!text.includes('e-Stamp Serial Number:')) return [];
      const f = Object.fromEntries(text.split('\n').filter((l) => l.includes(':'))
        .map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
      const n = f['e-Stamp Serial Number'];
      return /^\d{18}$/.test(n) ? [{ number: n, state: 'KL', fields: {
        ...f, stamp_duty: f['Amount of Stamp Paper Purchased in Numeral'] ?? '', first_party: f['First Party Name'] ?? '',
        second_party: f['Second Party Name'] ?? '' } }] : [];
    },
  },
  {
    name: 'Bihar', numberType: 'Certificate No.',
    find: ({ text }) => [...text.matchAll(/\bBR\d{21}\b/g)].map((m) => {
      const p = text.startsWith(m[0] + '|') ? text.split('|') : []; // QR: BR…|amount|duty|0|0|0|party|
      return { number: m[0], state: 'BR', fields: p.length > 6 ? { stamp_duty: p[1], first_party: p[6] } : {} };
    }),
  },
  {
    name: 'Jharkhand receipt', numberType: 'Receipt No.',
    find: ({ text }) => {
      const qr = /^([0-9a-f]{20})-Date:(.*?)-Amount:(\d+)-(.*?)-(.*)$/s.exec(text);
      if (qr) return [{ number: qr[1], state: 'JH', fields: { issued: qr[2], stamp_duty: qr[3], first_party: qr[4], document: qr[5] } }];
      const n = label(text, 'Receipt Number', '([0-9a-f]{20})\\b');
      return n ? [{ number: n, state: 'JH', fields: {
        issued: label(text, 'Receipt Date'), stamp_duty: label(text, 'Receipt Amount', '(\\d+)'),
        first_party: label(text, 'Paid By'), district: label(text, 'District Name'), grn: label(text, 'GRN Number', '(\\d+)') } }] : [];
    },
  },
  {
    name: 'Haryana e-GRAS', numberType: 'Certificate No.',
    find: ({ text, from }) => {
      const hasLetter = (s: string) => /[A-Z]/.test(s);
      if (from === 'Code 39') return /^[A-Z0-9]{8,16}$/.test(text) && hasLetter(text) && !text.startsWith('IN-')
        ? [{ number: text, state: 'HR', fields: {} }] : [];
      const n = label(text, 'Certificate No\\.', '([A-Z0-9]{6,16})\\b');
      if (!n || !hasLetter(n) || !/GRN No/.test(text)) return [];
      return [{ number: n, state: 'HR', fields: {
        grn: label(text, 'GRN No\\.', '(\\d+)'), issued: label(text, 'Date', '([\\d/]+)'), stamp_duty: label(text, 'Paid', '₹\\s*(\\d+)') } }];
    },
  },
];
