// Run: node scripts/egras.check.mjs  (no network: only the link rule)
import assert from 'node:assert';
const { allowed } = await import('../api/egras.ts');
const ok = 'http://egrashry.nic.in/webpages/reports/stamp_rpt.aspx?NOA5CX+y/z=';
assert(allowed(ok) && allowed(ok.replace('http:', 'https:')) && allowed(ok.replace('stamp_rpt', 'Stamp_Rpt')) && allowed(ok.replace('.aspx', '')));
for (const bad of ['', 'not a url', 'http://egrashry.nic.in.evil.com/webpages/reports/stamp_rpt.aspx', 'http://evil.com/?egrashry.nic.in',
  'http://egrashry.nic.in/other.aspx', 'http://egrashry.nic.in/webpages/reports/stamp_rpt.aspx.evil', 'http://egrashry.nic.in:8080/webpages/reports/stamp_rpt.aspx', 'file:///etc/passwd',
  'http://user@egrashry.nic.in/webpages/reports/stamp_rpt.aspx', 'http://169.254.169.254/latest/meta-data'])
  assert.equal(allowed(bad), null, bad);
console.log('OK');
