// THE pattern table: one row per stamp-issuing system. No per-state code.
// A new SHCIL state needs nothing; a new issuing system is one new row.

export type NumberType = 'Certificate No.' | 'Receipt No.' | 'e-Franking No.' | 'Serial No.';
export type Source = 'Text' | 'OCR text' | 'QR' | 'Data Matrix' | 'Code 128' | 'Code 39' | 'e-GRAS portal' | 'Printed number';

/** One piece of text found on a page. `fields` is set when a SHCIL QR was already unwrapped. */
export interface Gathered { text: string; from: Source; fields?: Record<string, string> }
export interface Found { number: string; state: string; fields: Record<string, string> }
export interface System { name: string; numberType: NumberType; find(g: Gathered): Found[] }

const SHCIL_NO = /IN-([A-Z]{2})\d{14}[A-Z]/g;
const firstNumber = (s = '') => (/^\s*([\d,]+)/.exec(s)?.[1] ?? '').replace(/,/g, ''); // "1,30,00,000" / "100\n (One…)"
const label = (text: string, name: string, value = '([^\\n]+)') =>
  new RegExp(`${name}\\s*:?\\s*${value}`).exec(text)?.[1]?.trim() ?? '';

/** Jharkhand receipt: a value runs to the next printed label, as long names wrap onto a second line. */
const JH_LABELS = ['Receipt Date', 'Receipt Amount', 'Amount In Words', 'Document Type', 'District Name', 'Stamp Duty Paid By',
  'Purpose of stamp duty paid', 'First Party Name', 'Second Party Name', 'GRN Number'];
const jhValue = (text: string, name: string) =>
  (new RegExp(`${name}\\s*:([\\s\\S]{0,250}?)(?:(?:${JH_LABELS.join('|')})\\s*:|-:)`).exec(text)?.[1] ?? '').replace(/\s+/g, ' ').trim();

/**
 * Haryana soft copy: the PDF stores its labels and values apart. After the first "State :" come the seller's name, the
 * buyer's name, two address lines and a masked phone. Any other shape (a wrapped name, a missing line) gives no parties:
 * blank is better than a name in the wrong column.
 */
function hrParties(text: string): Record<string, string> {
  const lines = (/\nState :[ \t]*\n([\s\S]*?)\nName :/.exec(text)?.[1] ?? '').split('\n').map((l) => l.trim());
  return lines.length === 5 && lines.every(Boolean) && /^\d+\*+\d+$/.test(lines[4]) ? { first_party: lines[0], second_party: lines[1] } : {};
}

export const SYSTEMS: System[] = [
  {
    name: 'SHCIL e-Stamp', numberType: 'Certificate No.',
    find: ({ text, from, fields }) => {
      if (fields) {
        const n = fields['certificate_no'] ?? '';
        const m = /^IN-([A-Z]{2})\d{14}[A-Z]$/.exec(n);
        return m ? [{ number: n, state: m[1], fields: { ...fields, stamp_duty: firstNumber(fields['stamp_duty']) } }] : [];
      }
      // Scanner OCR splits long digit runs ("IN-TN72236741 1 76200Y"); a real text layer is taken as it is.
      const t = from === 'OCR text' ? text.replace(/IN-[A-Z]{2}[\d ]{14,24}[A-Z]/g, (n) => n.replace(/ /g, '')) : text;
      return [...t.matchAll(SHCIL_NO)].map((m) => ({ number: m[0], state: m[1], fields: {} }));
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
        ...f, issued: f['Stamp Paper Purchased on'] ?? '', stamp_duty: firstNumber(f['Amount of Stamp Paper Purchased in Numeral']), first_party: f['First Party Name'] ?? '',
        second_party: f['Second Party Name'] ?? '' } }] : [];
    },
  },
  {
    name: 'Bihar', numberType: 'Certificate No.',
    find: ({ text }) => [...text.matchAll(/\bBR\d{21}\b/g)].map((m) => {
      const p = text.startsWith(m[0] + '|') ? text.split('|') : []; // QR: BR…|amount|duty|0|0|0|party|
      return { number: m[0], state: 'BR', fields: p.length > 6 ? { stamp_duty: firstNumber(p[1]), first_party: p[6] } : {} };
    }),
  },
  {
    name: 'Jharkhand receipt', numberType: 'Receipt No.',
    find: ({ text }) => {
      const qr = /^([0-9a-f]{20})-Date:(.*?)-Amount:([\d,]+)-(.*?)-(.*)$/s.exec(text);
      if (qr) return [{ number: qr[1], state: 'JH', fields: { issued: qr[2], stamp_duty: firstNumber(qr[3]), first_party: qr[4], document: qr[5] } }];
      const n = label(text, 'Receipt Number', '([0-9a-f]{20})\\b');
      return n ? [{ number: n, state: 'JH', fields: {
        issued: jhValue(text, 'Receipt Date'), stamp_duty: firstNumber(label(text, 'Receipt Amount', '([\\d,]+)')),
        first_party: jhValue(text, 'First Party Name'), second_party: jhValue(text, 'Second Party Name'),
        duty_paid_by: jhValue(text, 'Stamp Duty Paid By'), document_type: jhValue(text, 'Document Type'),
        purpose: jhValue(text, 'Purpose of stamp duty paid'), district: jhValue(text, 'District Name'), grn: label(text, 'GRN Number', '(\\d+)') } }] : [];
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
        grn: label(text, 'GRN No\\.', '(\\d+)'), issued: label(text, 'Date', '([\\d/]+)'), stamp_duty: firstNumber(label(text, 'Paid', '₹\\s*([\\d,]+)')),
        ...hrParties(text), purpose: /Purpose :[ \t]*([^\n]*)/.exec(text)?.[1].trim() ?? '' } }];
    },
  },
  {
    // Data Matrix on the pink franking imprint: MONddyy hhmmss amount(7) ??? machine(7) id(13) counter(8), then binary.
    // The number is printed under the amount as machine + id + "-" + counter. Telangana uses it alone; Bihar stamp paper
    // carries it next to the e-Stamp QR (page-reader then keeps the e-Stamp number). The imprint does not say the state.
    name: 'e-Franking', numberType: 'e-Franking No.',
    find: ({ text, from }) => {
      const m = from === 'Data Matrix' && /^([A-Z]{3})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{7})[A-Z0-9]{3}(\d{7})(\d{13})(\d{8})/.exec(text);
      if (!m) return [];
      const [, mon, dd, yy, hh, mi, ss, amount, machine, id, counter] = m;
      return [{ number: `${machine}${id}-${counter}`, state: '', fields: {
        issued: `${dd}-${mon[0]}${mon.slice(1).toLowerCase()}-20${yy} ${hh}:${mi}:${ss}`, stamp_duty: String(Number(amount)), franking_machine: machine } }];
    },
  },
];
