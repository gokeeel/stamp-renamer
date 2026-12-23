import type { Decode } from './page-reader';
import type { DecodeReply } from './barcode.worker';
import { ReaderStopped } from './errors';

/** Far above the slowest real pass (a few seconds): only a reader that died without a word gets here. */
const SILENT_MS = 90_000;
type Codes = DecodeReply['codes'];

/** One barcode worker. Any sign of death fails what it was doing at once, instead of leaving the batch waiting forever. */
class Reader {
  dead = false;
  private readonly worker = new Worker(new URL('./barcode.worker', import.meta.url), { type: 'module' });
  private readonly pending = new Map<number, { done: (c: Codes) => void; fail: (e: Error) => void; timer: number }>();
  private nextId = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<DecodeReply>) => {
      const job = this.pending.get(data.id);
      if (!job) return;
      this.pending.delete(data.id);
      clearTimeout(job.timer);
      if (data.error) job.fail(new Error(`Barcode reader failed: ${data.error}`)); else job.done(data.codes);
    };
    this.worker.onerror = (e) => this.stop(e.message || 'it could not start');
    this.worker.onmessageerror = () => this.stop('its answer was unreadable');
  }

  decode: Decode = (image, cleanup, hints, payloads) => new Promise((done, fail) => {
    if (this.dead) return fail(new ReaderStopped('The barcode reader stopped'));
    const id = ++this.nextId;
    this.pending.set(id, { done, fail, timer: window.setTimeout(() => this.stop('no answer'), SILENT_MS) });
    this.worker.postMessage({ id, image, cleanup, hints, payloads }, [image.data.buffer]);
  });

  stop(why: string): void {
    this.dead = true;
    this.worker.terminate();
    for (const job of this.pending.values()) { clearTimeout(job.timer); job.fail(new ReaderStopped(`The barcode reader stopped: ${why}`)); }
    this.pending.clear();
  }
}

/** The barcode readers of one run, and one loaded spare: a reader that dies is replaced even while the internet is down. */
export class BarcodeReaders {
  private readonly all = new Set<Reader>();
  private spare?: Promise<Reader>;

  /** Started and proven on a blank image, so its code and its decoder are both in memory. */
  private async open(): Promise<Reader> {
    const r = new Reader();
    this.all.add(r);
    try { await r.decode(new ImageData(8, 8), 'none'); } catch (e) { r.stop('it could not start'); this.all.delete(r); throw e; }
    return r;
  }

  private keepSpare(): void { this.spare = this.open(); this.spare.catch(() => { this.spare = undefined; }); }

  /** One reader per lane. Fails when they cannot be downloaded. */
  async lanes(n: number): Promise<Decode[]> {
    const readers = await Promise.all(Array.from({ length: n }, () => this.open()));
    this.keepSpare();
    await this.spare;
    return readers.map((first) => {
      let r = first;
      return async (image, cleanup, hints, payloads) => {
        if (r.dead) {
          this.all.delete(r);
          const next = this.spare ?? this.open();
          this.spare = undefined;
          r = await next;
          this.keepSpare();
        }
        return r.decode(image, cleanup, hints, payloads);
      };
    });
  }

  /** Gives the readers' memory back (hundreds of MB after a big batch). */
  close(): void { for (const r of this.all) r.stop('the batch ended'); this.all.clear(); this.spare = undefined; }
}
