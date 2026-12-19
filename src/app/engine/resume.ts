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
