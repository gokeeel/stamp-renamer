import { hasExtension, viaExtension } from './egras-extension';

describe('the e-GRAS reader extension, seen from the page', () => {
  // Stands in for extension/bridge.js: marks the page and answers each fetch request through postMessage.
  function fakeBridge(answer: (link: string) => object) {
    document.documentElement.dataset['egrasReader'] = '1';
    const onMessage = (e: MessageEvent) => {
      // Delivered as a real browser does (jsdom's postMessage sets neither source nor origin).
      if (e.data?.type === 'egras-reader:fetch') setTimeout(() => dispatchEvent(new MessageEvent('message', {
        data: { type: 'egras-reader:result', id: e.data.id, ...answer(e.data.link) }, origin: location.origin, source: window })));
    };
    addEventListener('message', onMessage);
    return () => { removeEventListener('message', onMessage); delete document.documentElement.dataset['egrasReader']; };
  }

  it('is absent until the extension marks the page', () => {
    expect(hasExtension()).toBe(false);
    const stop = fakeBridge(() => ({}));
    expect(hasExtension()).toBe(true);
    stop();
  });

  it('turns the base64 answer back into the PDF bytes', async () => {
    const stop = fakeBridge(() => ({ pdf: btoa('%PDF-1.7 x') }));
    expect(new TextDecoder().decode(await viaExtension('http://egrashry.nic.in/webpages/reports/stamp_rpt.aspx?a'))).toBe('%PDF-1.7 x');
    stop();
  });

  it('passes the extension\'s error on', async () => {
    const stop = fakeBridge(() => ({ error: 'e-GRAS answered 500' }));
    await expect(viaExtension('http://egrashry.nic.in/webpages/reports/stamp_rpt.aspx?a')).rejects.toThrow('e-GRAS answered 500');
    stop();
  });

  it('ignores an answer from another origin', async () => {
    const stop = fakeBridge(() => ({ pdf: btoa('%PDF-1.7 x') }));
    const onFetch = (e: MessageEvent) => e.data?.type === 'egras-reader:fetch' &&
      dispatchEvent(new MessageEvent('message', { data: { type: 'egras-reader:result', id: e.data.id, error: 'spoofed' }, origin: 'https://evil.example', source: window }));
    addEventListener('message', onFetch);
    expect(new TextDecoder().decode(await viaExtension('http://egrashry.nic.in/webpages/reports/stamp_rpt.aspx?a'))).toBe('%PDF-1.7 x');
    removeEventListener('message', onFetch);
    stop();
  });
});
