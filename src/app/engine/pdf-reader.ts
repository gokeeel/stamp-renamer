import { GlobalWorkerOptions } from 'pdfjs-dist';

/** pdf.js's own decoders for JPEG 2000, JBIG2 and colour profiles. Without them a scan draws blank, silently. */
const DECODERS = ['openjpeg.wasm', 'jbig2.wasm', 'qcms_bg.wasm'];
const decoders = new Map<string, Uint8Array>();
let loading: Promise<void> | undefined;

const bytes = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};

/**
 * Downloads the PDF reader once and keeps it in memory. pdf.js starts a worker per PDF and used to download it from the
 * site each time; after one failed download it gives up on workers until the page is reloaded, so a short internet cut
 * failed every later file ("Setting up fake worker failed"). A failed load here can simply be tried again.
 */
export function loadPdfReader(): Promise<void> {
  return loading ??= (async () => {
    const [worker] = await Promise.all([bytes('/pdfjs/pdf.worker.min.mjs'),
      ...DECODERS.map(async (name) => { decoders.set(name, await bytes(`/pdfjs/wasm/${name}`)); })]);
    GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([worker as BlobPart], { type: 'text/javascript' }));
  })().catch((e) => { loading = undefined; throw e; });
}

/** Hands pdf.js its decoders from memory instead of the network. */
export class LoadedDecoders {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const data = decoders.get(filename);
    if (!data) throw new Error(`PDF decoder not loaded: ${filename}`);
    return data.slice(); // a copy: the bytes may be handed over to the worker
  }
}
