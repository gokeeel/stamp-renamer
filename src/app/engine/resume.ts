import type { StampRow, StampType } from './batch';
import { canResume, failed } from './errors';

export interface InputFile { file: File; path: string }
/** id of the removed row, and how many pages its file has (0: the file itself could not be opened). */
export interface Removed { id: number; pages: number }
export interface BatchFile { path: string; size: number }
/** One batch as kept in History: the file list and the rows read, never the PDFs. */
export interface Batch {
  id: string; name: string; /** Absent in batches saved before there was a choice. */ type?: StampType; /** Started. */ at: number; updatedAt: number;
  /** Time spent reading (ms), every resume included. Absent in batches first read before it was kept. */ took?: number;
  /** Same folder with the same files = same signature. */ signature: string; runAgain: boolean;
  /** In reading order. A row's id is (place in this list + 1) x 100,000 + its page, so ids survive a resume. */
  files: BatchFile[];
  /** Pages a person removed from the list: never read again. */ removed: Removed[];
  rows: StampRow[];
}
/** The light line shown in the History list. */
export interface Summary {
  id: string; name: string; type?: StampType; at: number; updatedAt: number; took?: number; signature: string; runAgain: boolean;
  files: number; filesLeft: number; pages: number; renamed: number; errors: number; retry: number;
  /** Chosen as a folder (else as single files), so Resume opens the right chooser. */ folder: boolean;
}

export const SLOT = 100_000; // ponytail: < 100,000 pages per PDF
const slotOf = (id: number) => Math.floor(id / SLOT) - 1;

/** Files not read to the end yet. A file is done with its own Error row, or with every page read or removed. */
export function filesLeft(b: Pick<Batch, 'files' | 'rows' | 'removed'>): Set<string> {
  const have = b.files.map(() => ({ n: 0, pages: 0, whole: false }));
  for (const r of b.rows) { const h = have[slotOf(r.id)]; if (!r.page) h.whole = true; else { h.n++; h.pages = r.pages; } }
  for (const { id, pages } of b.removed) { const h = have[slotOf(id)]; if (id % SLOT) { h.n++; h.pages = pages; } else h.whole = true; }
  return new Set(b.files.filter((_, k) => !have[k].whole && !(have[k].pages && have[k].n >= have[k].pages)).map((f) => f.path));
}

export function summarise(b: Batch): Summary {
  return {
    id: b.id, name: b.name, type: b.type, at: b.at, updatedAt: b.updatedAt, took: b.took, signature: b.signature, runAgain: b.runAgain,
    files: b.files.length, filesLeft: filesLeft(b).size, folder: b.files.some((f) => f.path.includes('/')),
    pages: b.rows.filter((r) => r.page).length, renamed: b.rows.filter((r) => r.status === 'Renamed').length,
    errors: b.rows.filter(failed).length, retry: b.rows.filter(canResume).length,
  };
}

export const unfinished = (s: Summary): boolean => s.filesLeft > 0 || s.retry > 0;
export const stateOf = (s: Summary): 'Incomplete' | 'Has errors' | 'Complete' => (s.filesLeft ? 'Incomplete' : s.errors ? 'Has errors' : 'Complete');

/** 474000 ms: "7 min 54 s". */
export function timeTaken(ms?: number): string {
  if (ms === undefined) return '—';
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`;
}

/** A short fingerprint of the file list (cyrb53): tells a folder run twice from another folder with the same name. */
export function signatureOf(files: BatchFile[]): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of files.map((f) => `${f.path}:${f.size}`).sort().join('\n')) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  return `${files.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

export interface ResumePlan {
  files: Map<string, File>; batchFiles: BatchFile[]; kept: StampRow[];
  /** Files that still need reading but were not chosen (or changed since). */ missing: number;
  /** Chosen files that are not part of this batch. */ extra: number;
  /** Is there anything to read? */ work: boolean;
}

/**
 * What a resume reads: failed pages that may work now, and files not read yet. Every other row is kept as it is.
 * Files are matched by path, else by an unambiguous name and size (the folder was moved, or its parent was chosen).
 * A file whose size changed is a different file: accepted only where nothing was read from the old one (say, its
 * password has been removed); pages already read are never replaced.
 */
export function planResume(b: Batch, chosen: InputFile[]): ResumePlan {
  const byPath = new Map(chosen.map((c) => [c.path, c.file]));
  const byName = new Map<string, File | null>();
  const key = (name: string, size: number) => `${name}\n${size}`;
  for (const { file } of chosen) { const k = key(file.name, file.size); byName.set(k, byName.has(k) ? null : file); }
  const readFrom = new Set(b.rows.filter((r) => r.page && !canResume(r)).map((r) => r.path));
  const files = new Map<string, File>(), changed = new Set<string>(), used = new Set<File>();
  const batchFiles = b.files.map((f) => {
    const same = byPath.get(f.path), name = f.path.split('/').pop()!;
    let file = same && same.size === f.size ? same : byName.get(key(name, f.size)) ?? undefined;
    if (!file && same) { used.add(same); if (!readFrom.has(f.path)) { file = same; changed.add(f.path); } }
    if (!file) return f;
    files.set(f.path, file); used.add(file);
    return { path: f.path, size: file.size };
  });
  const again = (r: StampRow) => files.has(r.path) && (canResume(r) || changed.has(r.path));
  const kept = b.rows.filter((r) => !again(r));
  const left = filesLeft({ files: b.files, removed: b.removed, rows: b.rows.filter((r) => !canResume(r) && !changed.has(r.path)) });
  return { files, batchFiles, kept, missing: [...left].filter((p) => !files.has(p)).length,
    extra: chosen.filter((c) => !used.has(c.file)).length, work: [...left].some((p) => files.has(p)) };
}

/** Pages read at once, as the person chose on this computer: 1 (least memory), 2 or 4 (fastest). Golden run, 751 pages
 *  (Dec 2026), tab memory / peak CPU: 1 = 14:19, 0.7 GB, 104%; 2 = 8:27, 1.3 GB, 185%; 4 = 7:54, 2.1 GB, 357%.
 *  Same results on all three. 4 is only 7% faster than 2, so 2 stays the default. */
export const LANE_CHOICES = [1, 2, 4] as const;
const LANES_KEY = 'stamp-renamer.lanes';
export function savedLanes(fallback: number): number {
  const n = Number(localStorage.getItem(LANES_KEY));
  return (LANE_CHOICES as readonly number[]).includes(n) ? n : fallback;
}
export function saveLanes(n: number): void { localStorage.setItem(LANES_KEY, String(n)); }
