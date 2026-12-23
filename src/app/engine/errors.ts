import type { StampRow } from './batch';

/** Why a page or file could not be read, in the terms a person can act on. */
export type Cause = 'internet' | 'reader' | 'portal' | 'moved' | 'other' | 'locked' | 'damaged' | 'notpdf';

/** The barcode or PDF reader died or stopped answering. The page itself may be fine, so it is worth a second try. */
export class ReaderStopped extends Error { override name = 'ReaderStopped'; }

export interface CauseInfo { label: string; /** What to do about it. */ action: string; /** Would reading the same file again help? */ resume: boolean }
export const CAUSES: Record<Cause, CauseInfo> = {
  internet: { label: 'Internet dropped while reading', action: 'Can resume', resume: true },
  reader: { label: 'The reader stopped working', action: 'Can resume', resume: true },
  portal: { label: 'The Haryana government site did not answer', action: 'Can resume later', resume: true },
  moved: { label: 'File moved, renamed or changed while reading', action: 'Choose the files again', resume: true },
  other: { label: 'Could not be read', action: 'Can resume', resume: true },
  locked: { label: 'Password-protected PDF', action: 'Remove the password first', resume: false },
  damaged: { label: 'Damaged or empty PDF', action: 'Ask for a new copy', resume: false },
  notpdf: { label: 'Not a PDF', action: 'Not read', resume: false },
};

/** Sorts an exception from opening a file or reading a page. */
export function causeOf(e: unknown): Cause {
  const name = (e as Error)?.name ?? '', text = String((e as Error)?.message ?? e);
  if (name === 'PasswordException') return 'locked';
  if (name === 'InvalidPDFException' || /invalid pdf|no pages/i.test(text)) return 'damaged';
  if (name === 'NotReadableError' || name === 'NotFoundError') return 'moved';
  if (/failed to fetch|networkerror|load failed|dynamically imported/i.test(text)) return 'internet';
  if (name === 'ReaderStopped' || /worker/i.test(text)) return 'reader';
  return 'other';
}

type Failed = Pick<StampRow, 'status' | 'cause' | 'readFrom'>;
/** A failure still standing: a page whose number a person has typed since is settled. */
export const failed = (r: Failed): boolean => r.readFrom !== 'Edited' && (r.status === 'Error' || !!r.cause);
export const canResume = (r: Failed): boolean => failed(r) && CAUSES[r.cause ?? 'other'].resume;

/** "90 × Internet dropped…": the failures of a batch by reason, biggest group first. */
export function errorGroups(rows: Failed[]): (CauseInfo & { cause: Cause; count: number })[] {
  const count = new Map<Cause, number>();
  for (const r of rows) if (failed(r)) count.set(r.cause ?? 'other', (count.get(r.cause ?? 'other') ?? 0) + 1);
  return [...count].map(([cause, n]) => ({ cause, count: n, ...CAUSES[cause] })).sort((a, b) => b.count - a.count);
}
