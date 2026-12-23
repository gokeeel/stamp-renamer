import { StampRow } from '../engine/batch';

export type Column = { header: string; value: (r: StampRow) => string | number };

/** Details every stamp system can carry, shown once under one plain name. Each lists the field keys it is read from. */
const COMMON: [string, string[]][] = [
  ['Issued', ['issued', 'Stamp Paper Purchased on']],
  ['Stamp duty', ['stamp_duty', 'Amount of Stamp Paper Purchased in Numeral']],
  ['First party', ['first_party', 'First Party Name']],
  ['Second party', ['second_party', 'Second Party Name']],
  ['Duty paid by', ['duty_paid_by']],
  ['Purchased by', ['purchased_by']],
  ['GRN', ['grn', 'Govt. Reference No.(GRN)']],
];
/** Keys never shown as extra columns: the number itself again, or a parser's internal tag. */
const HIDDEN = new Set(['format', 'certificate_no', 'e-Stamp Serial Number', ...COMMON.flatMap(([, keys]) => keys)]);

/** One line per cell: QR and text layers carry line breaks ("0\n(Zero)"). */
const oneLine = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
/** snake_case keys from the readers become plain headers; labels printed on the stamp stay as printed. */
const title = (k: string) => (/^[a-z_]+$/.test(k) ? k[0].toUpperCase() + k.slice(1).replaceAll('_', ' ') : k);

/** The stamp list layout: what the page is and what it became, the common details, then every other detail in one column. */
export function columns(rows: StampRow[]): Column[] {
  const fixed: Column[] = [
    { header: 'Original file', value: (r) => r.path }, { header: 'Page', value: (r) => r.page },
    { header: 'Pages in file', value: (r) => r.pages }, { header: 'New file name', value: (r) => r.newName },
    { header: 'Status', value: (r) => r.status }, { header: 'Number', value: (r) => r.number },
    { header: 'Number type', value: (r) => r.numberType }, { header: 'Stamp system', value: (r) => r.system },
    { header: 'State', value: (r) => r.state }, { header: 'Read from', value: (r) => r.readFrom },
  ];
  const common: Column[] = COMMON.filter(([, keys]) => rows.some((r) => keys.some((k) => r.fields[k])))
    .map(([header, keys]) => ({ header, value: (r) => oneLine(keys.map((k) => r.fields[k]).find(Boolean)) }));
  // Details only some stamp systems carry (Kerala's addresses, SHCIL's account reference…): kept, but in one column
  // instead of a column each that is empty for most rows.
  const other = (r: StampRow) => Object.keys(r.fields).filter((k) => !HIDDEN.has(k) && oneLine(r.fields[k])).sort()
    .map((k) => `${title(k)}: ${oneLine(r.fields[k])}`).join('; ');
  return [...fixed, ...common, { header: 'Note', value: (r) => [r.note, r.seen].filter(Boolean).join('. ') }, { header: 'Other details', value: other }];
}

/** Text from a document must never run as a spreadsheet formula. */
export const safeCell = (v: string | number) =>
  typeof v === 'string' && /^[=+\-@\t\r＝＋－＠]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
