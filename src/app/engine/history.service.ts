import { Injectable, signal } from '@angular/core';
import type { StampRow } from './batch';
import { Batch, Summary, summarise } from './resume';

export const KEEP_DAYS = 14;
/** Below this much free browser storage a batch may not fit, so the person is asked before, not after, it is lost. */
const LOW_SPACE = 20 * 1024 * 1024;
const SWITCH = 'stamp-renamer.history';

export interface Hit { batch: Summary; row: StampRow }
export interface PastScan { name: string; at: number; path: string; size: number; page: number }

const wait = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const isFull = (e: unknown) => (e as Error)?.name === 'QuotaExceededError';
export const lockName = (id: string) => `stamp-batch-${id}`;

/** Past batches, kept in this browser on this computer for KEEP_DAYS days: the lists only, never the PDFs, and never uploaded. */
@Injectable({ providedIn: 'root' })
export class HistoryService {
  readonly on = signal(localStorage.getItem(SWITCH) !== 'off');
  /** Newest first. */
  readonly batches = signal<Summary[]>([]);
  /** Batches being read right now, in this tab or another. */
  readonly running = signal<Set<string>>(new Set());
  /** Storage is full: reading waits until space is made or History is turned off. */
  readonly full = signal(false);
  /** History cannot be used at all here (a private window, or blocked): said once, reading goes on. */
  readonly problem = signal('');

  private db?: Promise<IDBDatabase>;
  private waiting: (() => void)[] = [];
  private again = 0;
  /** Deleted on purpose: a late save must not bring them back. */
  private readonly deleted = new Set<string>();

  constructor() {
    localStorage.removeItem('stamp-renamer.unfinished'); // the old single unfinished batch; History replaced it
    void this.refresh();
  }

  private open(): Promise<IDBDatabase> {
    return this.db ??= new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open('stamp-renamer', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('summaries', { keyPath: 'id' }); r.result.createObjectStore('batches', { keyPath: 'id' }); };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    }).catch((e) => { this.db = undefined; throw e; });
  }

  /** One transaction over both stores: the list line and its batch are always written and deleted together. */
  private async write(work: (summaries: IDBObjectStore, batches: IDBObjectStore) => void): Promise<void> {
    const tx = (await this.open()).transaction(['summaries', 'batches'], 'readwrite');
    await new Promise<void>((ok, fail) => {
      tx.oncomplete = () => ok();
      tx.onabort = () => fail(tx.error); // a failed write aborts, and only then is the reason (storage full) known
      try { work(tx.objectStore('summaries'), tx.objectStore('batches')); } catch (e) { fail(e); try { tx.abort(); } catch { /* already over */ } }
    });
  }

  /** Reads the list again (another tab may have written), dropping batches past their time. */
  async refresh(): Promise<void> {
    try {
      const all = await wait<Summary[]>((await this.open()).transaction('summaries').objectStore('summaries').getAll());
      const held = (await navigator.locks?.query())?.held?.map((l) => l.name ?? '') ?? [];
      const running = new Set(all.filter((s) => held.includes(lockName(s.id))).map((s) => s.id));
      const limit = Date.now() - KEEP_DAYS * 86_400_000;
      const old = all.filter((s) => s.updatedAt < limit && !running.has(s.id));
      if (old.length) await this.write((s, b) => old.forEach(({ id }) => { s.delete(id); b.delete(id); }));
      this.running.set(running);
      // Look again while something is being read: a tab that was just closed holds its batch for a moment longer, and
      // that batch must then be offered for Resume, not shown as "Reading now" for good.
      clearTimeout(this.again);
      if (running.size) this.again = window.setTimeout(() => void this.refresh(), 3000);
      this.batches.set(all.filter((s) => !old.includes(s)).sort((a, b) => b.at - a.at));
    } catch (e) { this.fault(e); }
  }

  private fault(e: unknown): void {
    this.problem.set(`History can't be used in this window, so batches are not being saved (${(e as Error)?.message ?? e}).`);
  }

  turn(on: boolean): void {
    localStorage.setItem(SWITCH, on ? 'on' : 'off');
    this.on.set(on);
    if (!on) this.release();
  }

  /** Saves a batch as it stands. False: not saved. Never throws, so a storage problem cannot stop a page from being read. */
  async save(batch: Batch): Promise<boolean> {
    if (!this.on() || this.deleted.has(batch.id)) return false;
    const line = summarise(batch);
    try { await this.write((s, b) => { s.put(line); b.put(batch); }); }
    catch (e) { if (isFull(e)) this.full.set(true); else this.fault(e); return false; }
    this.problem.set('');
    this.batches.update((all) => [line, ...all.filter((s) => s.id !== line.id)].sort((a, b) => b.at - a.at));
    return true;
  }

  /** Called when a batch starts or resumes: it may be saved again even if its earlier entry was deleted. */
  async begin(id: string): Promise<void> {
    this.deleted.delete(id);
    if (!this.on()) return;
    void navigator.storage?.persist?.().catch(() => false); // asks the browser not to clear it when the disk runs low; it may refuse
    if (await this.low()) this.full.set(true);
  }

  private async low(): Promise<boolean> {
    const e = await navigator.storage?.estimate?.().catch(() => undefined);
    return !!e?.quota && e.quota - (e.usage ?? 0) < LOW_SPACE;
  }

  /** Resolves at once, or, while storage is full, when the person has made space or turned History off. */
  room(): Promise<void> { return this.full() ? new Promise((ok) => this.waiting.push(ok)) : Promise.resolve(); }
  private release(): void { this.full.set(false); this.waiting.splice(0).forEach((ok) => ok()); }

  /** After old batches were cleared: true when there is room again. */
  async spaceMade(): Promise<boolean> {
    if (await this.low()) return false;
    this.release();
    return true;
  }

  async get(id: string): Promise<Batch | undefined> {
    return wait<Batch | undefined>((await this.open()).transaction('batches').objectStore('batches').get(id));
  }

  async remove(ids: string[]): Promise<void> {
    ids.forEach((id) => this.deleted.add(id));
    try { await this.write((s, b) => ids.forEach((id) => { s.delete(id); b.delete(id); })); } catch (e) { this.fault(e); }
    await this.refresh();
  }

  /** Visits the batches one at a time, newest first, so weeks of history are never all in memory. Stop by returning false. */
  private async each(visit: (b: Batch, s: Summary) => boolean | void): Promise<void> {
    for (const s of this.batches()) { const b = await this.get(s.id); if (b && visit(b, s) === false) return; }
  }

  /** Every stamp number read before, with the scan it was on. */
  async pastNumbers(exceptId: string): Promise<Map<string, PastScan[]>> {
    const out = new Map<string, PastScan[]>();
    if (!this.on()) return out;
    try {
      await this.refresh();
      await this.each((b) => {
        if (b.id === exceptId) return;
        const size = new Map(b.files.map((f) => [f.path, f.size]));
        for (const r of b.rows) if (r.number) {
          const scan = { name: b.name, at: b.at, path: r.path, size: size.get(r.path) ?? 0, page: r.page };
          const list = out.get(r.number);
          if (list) list.push(scan); else out.set(r.number, [scan]);
        }
      });
    } catch (e) { this.fault(e); }
    return out;
  }

  /** Pages whose number, file, parties or other details contain the text. */
  async search(text: string, limit = 200): Promise<Hit[]> {
    const q = text.trim().toLowerCase(), out: Hit[] = [];
    if (q) await this.each((b, batch) => {
      for (const row of b.rows) {
        if (![row.number, row.path, ...Object.values(row.fields)].some((v) => v.toLowerCase().includes(q))) continue;
        out.push({ batch, row });
        if (out.length >= limit) return false;
      }
      return true;
    });
    return out;
  }

  /** Every row of every batch, each with its batch, for one CSV of the whole history. */
  async everything(): Promise<{ rows: StampRow[]; batchOf: Map<StampRow, Summary> }> {
    const rows: StampRow[] = [], batchOf = new Map<StampRow, Summary>();
    await this.each((b, s) => { for (const r of b.rows) { rows.push(r); batchOf.set(r, s); } });
    return { rows, batchOf };
  }
}

/** The warning for a number read before. Quiet only when the same folder is read again (same folder,
 *  file, size and page): the same file copied into another folder, or chosen on its own, is what a person needs to hear about. */
export function seenBefore(past: Map<string, PastScan[]>, r: StampRow, size: number): string | undefined {
  const hit = r.number ? past.get(r.number)?.find((p) => !(p.path.includes('/') && p.path === r.path && p.page === r.page && p.size === size)) : undefined;
  return hit && `Already in ${hit.name}, ${new Date(hit.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
}
