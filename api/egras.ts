// Relay for Haryana e-GRAS QR links. The page cannot read egrashry.nic.in itself (another site, and our CSP
// only allows our own), so it sends the QR's link here and gets the stamp's soft-copy PDF back, unchanged.
// Only e-GRAS stamp-report links are fetched; nothing is stored or logged.

const HOST = 'egrashry.nic.in';
const PATHS = ['/webpages/reports/stamp_rpt.aspx', '/webpages/reports/stamp_rpt']; // e-GRAS redirects to the second
const MAX_BYTES = 4_000_000; // Vercel answers at most 4.5 MB; a soft copy is ~180 KB

const fail = (status: number, message: string) =>
  new Response(message, { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });

/** Only http(s)://egrashry.nic.in/webpages/reports/stamp_rpt[.aspx]?..., default port. Everything else is refused. */
export function allowed(link: string): URL | null {
  let u: URL;
  try { u = new URL(link); } catch { return null; }
  return /^https?:$/.test(u.protocol) && u.hostname === HOST && !u.port && !u.username && PATHS.includes(u.pathname.toLowerCase()) ? u : null;
}

export default {
  async fetch(request: Request): Promise<Response> {
    let target = allowed(new URL(request.url).searchParams.get('u') ?? '');
    if (!target) return fail(400, 'Only Haryana e-GRAS stamp links are accepted');
    try {
      // Follow redirects by hand so every hop is checked against the same rule.
      for (let hop = 0; hop < 3; hop++) {
        const r = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(20_000),
          headers: { 'User-Agent': 'Mozilla/5.0 (DOQFY stamp reader)' } });
        if (r.status >= 300 && r.status < 400) {
          const next = allowed(new URL(r.headers.get('location') ?? '', target).href);
          if (!next) return fail(502, 'e-GRAS redirected somewhere else');
          target = next;
          continue;
        }
        if (!r.ok) return fail(502, `e-GRAS answered ${r.status}`);
        const body = new Uint8Array(await r.arrayBuffer());
        if (body.length > MAX_BYTES) return fail(502, 'e-GRAS answer too large');
        if (new TextDecoder().decode(body.subarray(0, 5)) !== '%PDF-') return fail(502, 'e-GRAS did not return a PDF');
        return new Response(body, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' } });
      }
      return fail(502, 'Too many redirects');
    } catch (e) {
      const why = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).name; // e.g. ECONNRESET, TimeoutError
      return fail(504, `e-GRAS did not answer (${why})`);
    }
  },
};
