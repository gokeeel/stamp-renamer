// The same link rules as the portal's relay (api/egras.ts): only Haryana e-GRAS stamp-report links are fetched.
const HOST = 'egrashry.nic.in';
const PATHS = ['/webpages/reports/stamp_rpt.aspx', '/webpages/reports/stamp_rpt']; // e-GRAS redirects to the second
const MAX_BYTES = 4_000_000; // a soft copy is ~180 KB

/** http(s)://egrashry.nic.in/webpages/reports/stamp_rpt[.aspx]?..., default port, no user name. Else null. */
export function allowed(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  return /^https?:$/.test(u.protocol) && u.hostname === HOST && !u.port && !u.username && PATHS.includes(u.pathname.toLowerCase()) ? u : null;
}

/** The soft-copy PDF as base64 (extension messages carry JSON). Fetched from this computer's own connection. */
export async function softCopy(link) {
  const u = allowed(link);
  if (!u) throw new Error('Only Haryana e-GRAS stamp links are accepted');
  u.protocol = 'https:'; // e-GRAS sends http to https anyway
  // A browser cannot inspect redirect hops; the final address is checked instead, and host_permissions let this
  // extension read egrashry.nic.in only, so a redirect elsewhere could not be read in the first place.
  const r = await fetch(u, { credentials: 'omit', signal: AbortSignal.timeout(20_000) });
  if (!allowed(r.url)) throw new Error('e-GRAS redirected somewhere else');
  if (!r.ok) throw new Error(`e-GRAS answered ${r.status}`);
  const body = new Uint8Array(await r.arrayBuffer());
  if (body.length > MAX_BYTES) throw new Error('e-GRAS answer too large');
  if (String.fromCharCode(...body.subarray(0, 5)) !== '%PDF-') throw new Error('e-GRAS did not return a PDF');
  let s = '';
  for (let i = 0; i < body.length; i += 0x8000) s += String.fromCharCode(...body.subarray(i, i + 0x8000));
  return btoa(s);
}
