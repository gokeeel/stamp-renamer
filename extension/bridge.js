// Runs inside the Stamp Renamer page. The page cannot talk to the extension directly, so this passes
// { link } from the page to the extension's worker and the PDF (or an error) back. It reads nothing else on the page.
document.documentElement.dataset.egrasReader = '1'; // tells the page the extension is installed

addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.type !== 'egras-reader:fetch') return;
  const { id, link } = e.data;
  chrome.runtime.sendMessage({ type: 'egras-fetch', link }, (answer) => {
    const result = answer ?? { error: chrome.runtime.lastError?.message ?? 'The extension did not answer' };
    postMessage({ type: 'egras-reader:result', id, ...result }, location.origin);
  });
});
