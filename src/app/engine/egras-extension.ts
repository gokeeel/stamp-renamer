// The "Stamp Renamer e-GRAS reader" browser extension (extension/ folder). e-GRAS does not answer cloud servers, so on
// the live site our relay cannot reach it; the extension fetches the soft copy from this computer's own connection.
// Its bridge script marks the page and passes messages; the page never talks to e-GRAS itself.

/** Set by extension/bridge.js when the extension is installed. */
export const hasExtension = () => document.documentElement.dataset['egrasReader'] === '1';

let lastId = 0;

/** The soft-copy PDF of one e-GRAS link, fetched by the extension. */
export function viaExtension(link: string): Promise<Uint8Array> {
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('The e-GRAS extension did not answer')), 30_000);
    function finish(error: Error | null, pdf = '') {
      clearTimeout(timer);
      removeEventListener('message', onMessage);
      if (error) reject(error); else resolve(Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0)));
    }
    function onMessage(e: MessageEvent) {
      if (e.source !== window || e.origin !== location.origin || e.data?.type !== 'egras-reader:result' || e.data.id !== id) return;
      finish(e.data.error ? new Error(e.data.error) : null, e.data.pdf);
    }
    addEventListener('message', onMessage);
    postMessage({ type: 'egras-reader:fetch', id, link }, location.origin);
  });
}
