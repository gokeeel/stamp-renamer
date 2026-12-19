import { SYSTEMS } from '../readers/systems';

export interface VendorCheck { matched: string[]; missing: string[]; extra: string[] }

/**
 * Compare what the vendor says they sent (pasted Excel cells, CSV, email or PDF text) with the numbers read from the scans.
 * missing = on the list, not in the scans; extra = scanned, not on the list.
 * ponytail: "missing" only knows numbers a reading rule recognises without a label (SHCIL IN-…, Bihar BR…); a Kerala,
 * Jharkhand or Haryana number on the list can match a scan but is not reported missing. Add list rules once a vendor sample exists.
 */
export function vendorCheck(text: string, scanned: string[]): VendorCheck {
  const t = text.toUpperCase();
  const listed = [...new Set(SYSTEMS.flatMap((s) => s.find({ text: t, from: 'Text' })).map((f) => f.number))];
  const scans = [...new Set(scanned.filter(Boolean))];
  const onList = (n: string) => t.includes(n.toUpperCase());
  return { matched: scans.filter(onList), missing: listed.filter((n) => !scans.includes(n)), extra: scans.filter((n) => !onList(n)) };
}
