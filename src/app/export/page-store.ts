/**
 * Where the pages cut out of longer PDFs wait until the ZIP has been saved. Browsers refuse more than about 500 MB of data made
 * by a page in memory, and then the download fails ("network error"). So these go into the site's own private files on disk,
 * which nobody sees. No browser says when a download has been saved, and removing them any earlier breaks it: they go half an
 * hour later.
 */
const PREFIX = 'zip-', KEPT = 30 * 60_000;

const root = () => navigator.storage.getDirectory();

/** One for each ZIP: puts pieces away and gives them back as one Blob that takes no memory. */
export function pageStore(): (pieces: Uint8Array[]) => Promise<Blob> {
  const name = `${PREFIX}${Date.now()}-${crypto.randomUUID()}`;
  let folder: Promise<FileSystemDirectoryHandle | undefined> | undefined, count = 0;
  const open = async () => (await root()).getDirectoryHandle(name, { create: true });
  return async (pieces) => {
    const dir = await (folder ??= open().catch(() => undefined));
    if (!dir) return new Blob(pieces as BlobPart[]); // no private files here (a private window, say): memory, as far as it goes
    const all = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of pieces) { all.set(p, at); at += p.length; }
    try {
      const file = await dir.getFileHandle(`${++count}`, { create: true }), out = await file.createWritable();
      await out.write(all); // in one go: page by page takes two to three times as long
      await out.close();
      return await file.getFile();
    } catch (e) {
      await (await root()).removeEntry(name, { recursive: true }).catch(() => {});
      throw (e as Error).name === 'QuotaExceededError' ? new Error('There is not enough free space on this computer.') : e;
    }
  };
}

/** Removes the pages of ZIPs made more than half an hour ago, and looks again later if there are newer ones. */
export async function removeOld(): Promise<void> {
  let left = false;
  try {
    const all = await root();
    for await (const [name, dir] of all.entries()) {
      if (dir.kind !== 'directory' || !name.startsWith(PREFIX)) continue;
      let last = Number(name.split('-')[1]); // when it was started; a big ZIP still being made gets new files all the time
      for await (const f of (dir as FileSystemDirectoryHandle).values()) last = Math.max(last, (await (f as FileSystemFileHandle).getFile()).lastModified);
      if (Date.now() - last > KEPT) await all.removeEntry(name, { recursive: true });
      else left = true;
    }
  } catch { /* no private files here, or another tab was faster */ }
  if (left) setTimeout(() => void removeOld(), KEPT);
}
