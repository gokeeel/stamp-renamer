// Self-check for extension/egras.js: the link rules, and (with a link argument) a real fetch from this computer.
// node scripts/extension.check.mjs ["<e-GRAS QR link>"]
import assert from 'node:assert';
import { allowed, softCopy } from '../extension/egras.js';

const ok = 'http://egrashry.nic.in/webpages/reports/stamp_rpt.aspx?abc';
assert.ok(allowed(ok));
assert.ok(allowed('https://EGRASHRY.nic.in/webpages/reports/stamp_rpt?abc'));
for (const bad of ['https://egrashry.nic.in.evil.com/webpages/reports/stamp_rpt', 'https://egrashry.nic.in:8443/webpages/reports/stamp_rpt',
  'https://u@egrashry.nic.in/webpages/reports/stamp_rpt', 'https://egrashry.nic.in/other', 'file:///c:/x', 'javascript:alert(1)', 'not a link'])
  assert.equal(allowed(bad), null, bad);
await assert.rejects(softCopy('https://example.com/'), /Only Haryana/);

const link = process.argv[2];
if (link) {
  const pdf = Buffer.from(await softCopy(link), 'base64');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  console.log(`real fetch: ${pdf.length} bytes of PDF`);
}
console.log('OK');
