import { StampRow } from './batch';
import type { InputFile } from './engine.service';

/** What survives a closed tab: the rows read so far and each file's size. Never the PDFs themselves. */
export interface Saved { at: number; sizes: Record<string, number>; rows: StampRow[] }

const KEY = 'stamp-renamer.unfinished';

// ponytail: localStorage holds ~5 MB, about 4,000 pages of rows; past that saving stops (the run itself is unaffected). IndexedDB if batches grow.
export function saveBatch(rows: StampRow[], inputs: InputFile[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), sizes: Object.fromEntries(inputs.map((i) => [i.path, i.file.size])), rows } satisfies Saved));
  } catch { /* storage full or blocked: carry on without it */ }
}

export function loadBatch(): Saved | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
}

export function forgetBatch(): void { try { localStorage.removeItem(KEY); } catch { /* nothing saved */ } }

/** Rows of files that are still here unchanged (same path, same size), with ids renumbered for this run's file order. */
export function carryOver(saved: Saved | null, inputs: InputFile[]): StampRow[] {
  if (!saved) return [];
  const index = new Map(inputs.map((i, k) => [i.path, k]));
  return saved.rows
    .filter((r) => index.has(r.path) && saved.sizes[r.path] === inputs[index.get(r.path)!].file.size)
    .map((r) => ({ ...r, id: (index.get(r.path)! + 1) * 100_000 + r.page }))
    .sort((a, b) => a.id - b.id);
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
