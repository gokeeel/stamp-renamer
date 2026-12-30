# Stamp Renamer — Complete Guide & Demo Playbook

---

## For Everyone (Plain Language)

### What does it do?

You give it a folder of stamp paper scans (PDF files). It reads every page, finds the stamp's certificate number, and renames each file to that number. You get a tidy set of files and a CSV list you can open in Excel.

### Step-by-step flow

```
You pick a folder or files
        ↓
Files are STAGED (nothing reads yet)
        ↓
You click START
        ↓
App reads PDFs one by one
  ↓ For each page:
  Try QR code first  ──────────────────────────────→ Found number → RENAMED ✓
        ↓ QR failed
  Try text layer (PDF's own text)  ────────────────→ Found number → RENAMED ✓
        ↓ No text
  Try government portal (Haryana e-GRAS)  ─────────→ Found number → RENAMED ✓
        ↓ Portal failed / not applicable
  Status: NO STAMP FOUND
        ↓ (You can click Retry OCR later)
  Tesseract reads the printed text in the image ───→ Found number → CHECK ✓ (you confirm)
        ↓ Nothing
  Stays as NO STAMP FOUND
        ↓
You PAUSE / RESUME / CANCEL at any time
        ↓
Finished → results shown in a table
        ↓
You EXPORT → CSV or ZIP (renamed PDFs + CSV inside)
```

### What each status means

| Status | Plain meaning |
|---|---|
| Renamed | Number found, file is ready to rename |
| Edited | You typed the number yourself |
| Duplicate | Same number on two pages — one becomes duplicate |
| Check | Number found but looks uncertain — you review it |
| No stamp found | App could not find any number on this page |
| Error | PDF could not be opened or read |
| Seen before | This number appeared in an earlier batch |

### Buttons explained

| Button | What it does |
|---|---|
| Choose folder / Choose files | Pick your stamp PDFs |
| Start | Begin reading (appears after you pick files) |
| Clear | Throw away the picked files without reading |
| Pause | Freeze after current pages finish; timer stops |
| Resume | Continue from where it paused |
| Cancel | Stop the whole run; keeps what was read so far |
| Retry OCR | Re-reads all "No stamp found" pages using printed text |
| Vendor list | Upload a list of expected numbers; app shows which are missing |
| Review | Go page by page through uncertain results |
| Export → CSV | Download a spreadsheet of all results |
| Export → ZIP | Download renamed PDFs + CSV in one archive |

---

## For Developers (Technical)

### Architecture overview

```
Browser (Angular 21, standalone components, signals)
│
├── app.ts / app.html / app.scss    ← Root shell, all UI state
│
├── engine/
│   ├── engine.service.ts           ← Orchestrates the full batch run
│   ├── batch.ts                    ← Pure batch rules (finalise, editNumber, Status types)
│   ├── page-reader.ts              ← Reads one PDF page (QR → text → portal → serial)
│   ├── barcode-readers.ts          ← Manages ZXing/ZBar/WASM barcode lanes
│   ├── history.service.ts          ← IndexedDB persistence (batches, pages, search)
│   ├── resume.ts                   ← Batch serialisation, resume planning, signatureOf
│   ├── pdf-reader.ts               ← PDF.js worker loader
│   ├── errors.ts                   ← Typed error causes (locked, moved, timeout…)
│   ├── vendor.ts                   ← Vendor list parsing and matching
│   ├── serial.ts                   ← Red-ink / traditional paper serial number reader
│   ├── serial-reader.ts            ← Tesseract.js OCR retry (black text, cert number)
│   ├── image.ts                    ← ImageData helpers (render at DPI, crop, binarise)
│   ├── qr-decode.ts                ← ZXing/ZBar QR decode wrapper
│   ├── qr-grid.ts                  ← Tracks QR positions across pages (layout learning)
│   ├── egras-extension.ts          ← Haryana e-GRAS browser extension relay
│   └── systems.ts                  ← Stamp system definitions (SHCIL, Bihar, Kerala…)
│
├── readers/
│   ├── match.ts                    ← Number format matchers, findMatches(), Source types
│   └── shcil-envelope.ts           ← SHCIL QR payload parser
│
├── export/
│   ├── csv.ts                      ← toCsv() — builds CSV with BOM for Excel
│   ├── columns.ts                  ← Column definitions for the CSV
│   ├── zip.ts                      ← toZip() — builds ZIP of renamed PDFs + CSV
│   ├── date.ts                     ← Date extraction helpers
│   └── page-store.ts               ← Temporary page image storage for ZIP
│
└── ui/
    ├── stamp-table.ts              ← Results table (editable, filterable, paginated)
    ├── sheet-view.ts               ← Sheet/grid view of results
    ├── history-view.ts             ← History tab (all past batches, search, CSV)
    ├── error-panel.ts              ← Resumable errors banner
    ├── odometer.ts                 ← Animated number counter widget
    ├── row-window.ts               ← Virtual scroll window for large batches
    ├── roll.ts                     ← Scroll utility
    └── theme.ts                    ← Dark/light theme toggle with ink-spread animation
```

---

### Execution flow (technical)

```
app.ts: onPick() / onDrop()
  → staged signal filled (InputFile[])
  → Start button appears

app.ts: startStaged()
  → signatureOf() checks history for matching unfinished batch
  → engine.start(name, files, stampType)

engine.service.ts: run()
  → cancelled = false, pauseFlag = false
  → loadPdfReader()          (PDF.js worker, one-time download)
  → BarcodeReaders.lanes(n)  (ZXing/ZBar WASM, n = 1/2/4 concurrent lanes)
  → jobs() async generator   (yields Job objects in file/page order)
  → Promise.all(lanes × process(job, decode))

jobs() generator per file:
  → openPdf() → PDFDocumentProxy
  → for each page p:
      if cancelled → free PDF, return
      yield { seq, base, pdf, release }
      if cancelled after yield → free remaining, return
      if pauseFlag → await pausePromise (timer frozen in app.ts)

process(job, decode):
  → if cancelled → release()
  → readOne(pdf, base, decode)
      → pdf.getPage(p)
      → page-reader.readPage(page, decode, portal, spots, type, serial.read)

page-reader.readPage() waterfall:
  1. Render page at 150 dpi → ImageData
  2. QR/barcode decode (ZXing first, then ZBar on failure)
     → qr-grid spots remembered → next pages try known location first
  3. If QR holds a URL → fetch pdfText() from SHCIL/Bihar portal
  4. pdfText() — PDF.js text layer extraction
     → match.findMatches() on extracted text
  5. If Haryana e-GRAS link → portal chain (rate-limited, one at a time)
  6. serial.read() — traditional paper printed number (red-ink Tesseract)
  → returns partial StampRow (number, system, state, fields, status, why)

engine.service.ts: add(seq, row)
  → batch.finalise([...rows, row]) — recomputes duplicates + newNames
  → saveSoon() → history.save() (IndexedDB, every 2s)

After run:
  → readers.close() (frees WASM workers)
  → serial.close()  (frees Tesseract worker)
  → history.refresh()

OCR Retry (retryAllOcr):
  → for each "No stamp found" row:
      openPdf() → render at 300 dpi → ImageData
      serial-reader.readCertNumber(image):
        → normaliseOcrText() (fix O→0, B→8, I→1, C→0, strip spaces)
        → 4 crops tried: top 40%, bottom 30%, middle 40-75%, bottom 20%
        → Tesseract.js SPARSE_TEXT on each crop
        → findMatches() on normalised result
        → extractIssuedDate() for Certificate Issued Date
      → status = 'Check', readFrom = 'OCR retry'

Export CSV:
  → toCsv(rows, columns)
  → columns.ts builds fixed + common + other detail columns
  → BOM prefix for Excel UTF-8

Export ZIP:
  → zip.ts: for each row with newName → PDFDocument.copyPages() → renamed PDF bytes
  → CSV added as stamp-list.csv inside ZIP
  → download() as .zip

History "Save all as CSV":
  → SUMMARY section (one row per batch: name, date, counts, state)
  → blank rows separator
  → DETAIL section (all rows from all batches, same format as single-batch CSV)
```

---

### Key data types

```typescript
// A single page result
interface StampRow {
  id: number;          // seq = (fileIndex+1)*SLOT + pageNo — also the sort key
  file: string;        // filename
  path: string;        // full path
  page: number;        // page number within PDF
  pages: number;       // total pages in PDF
  number: string;      // stamp cert number e.g. IN-KA86100058279521J
  status: Status;      // Renamed | Duplicate | Check | No stamp found | Error | Edited
  readFrom: Source | 'Edited' | 'OCR retry' | '';  // how number was found
  fields: Record<string, string>;  // issued date, parties, stamp duty etc.
  newName: string;     // e.g. renamed/IN-KA86100058279521J.pdf
  cause?: Cause;       // locked | moved | notpdf | timeout | …
  why?: Why;           // unreadable | no-number | link | portal | sticker | no-code
}

// What the UI shows during a run
interface Progress {
  running: boolean; paused: boolean; cancelled: boolean;
  fileNo: number; files: number; done: number; pages: number;
  startedAt: number; finishedAt: number; file: string;
}
```

---

### All execution paths and their outcomes

| Scenario | Path taken | Result |
|---|---|---|
| Clear QR, SHCIL format | QR decode → number extracted | Renamed |
| QR holds URL → SHCIL portal | QR → fetch PDF text → match | Renamed |
| Haryana e-GRAS link | QR → portal chain → fetch → match | Renamed |
| PDF has text layer, no QR | pdfText() → match | Renamed |
| Bihar scan | pdfText() → BR\d{21} match | Renamed |
| Traditional paper | serial.read() red-ink Tesseract | Renamed or Check |
| QR blurred, printed text clear | Retry OCR → Tesseract → match | Check |
| QR blurred, printed text also blurred | Retry OCR → no match | No stamp found |
| Duplicate number | finalise() detects count > 1 | Duplicate |
| Person types a number | editNumber() → Edited | Edited |
| Person confirms a Check | confirmNumber() | Renamed |
| PDF password-locked | openPdf() throws | Error (cause: locked) |
| File is not a PDF | jobs() checks extension | Error (cause: notpdf) |
| PDF reader times out (>4 min) | inTime() throws ReaderStopped | Error (cause: timeout) |
| Tab closed mid-run | history.save() every 2s → Resume on reopen | Resumes from last save |
| Cancel clicked | cancelled=true → generator stops after current pages | Partial results kept |
| Pause clicked | pauseFlag=true → generator awaits promise, timer frozen | Paused |
| Resume clicked | pauseFlag=false, startedAt shifted → generator unblocks | Continues |

---

### File-by-file use-case table

| File | What it does |
|---|---|
| `app.ts` | Root component: all signals, pick/stage/start/pause/cancel/export/review logic |
| `app.html` | Template: dropzone, start/clear, progress bar, tiles, table/sheet toggle, export menu |
| `engine.service.ts` | Runs batches, manages lanes, cancel/pause/resume, OCR retry, row signal |
| `batch.ts` | Pure functions: Status types, finalise(), editNumber(), confirmNumber(), numberProblem() |
| `page-reader.ts` | Reads one page: QR → text → portal → serial waterfall |
| `barcode-readers.ts` | Creates and manages ZXing/ZBar WASM decode workers (n lanes) |
| `history.service.ts` | IndexedDB: save/load batches, search numbers, track running batches |
| `resume.ts` | Batch serialisation, planResume(), signatureOf(), stateOf(), summarise() |
| `pdf-reader.ts` | Loads PDF.js worker once, shared across the app |
| `serial.ts` | Tesseract for traditional paper: red-ink isolation, findSerial() |
| `serial-reader.ts` | Tesseract for scanned e-stamps: 4-crop black-text OCR, normaliseOcrText() |
| `image.ts` | render() PDF page → ImageData at given DPI; crop helpers |
| `qr-decode.ts` | ZXing + ZBar QR/barcode decode; tries both on failure |
| `qr-grid.ts` | Learns where QR codes sit on pages; speeds up later pages |
| `match.ts` | findMatches(): regex patterns for all stamp number formats |
| `systems.ts` | SHCIL, Bihar, Kerala, Jharkhand, e-franking system definitions |
| `egras-extension.ts` | Haryana e-GRAS: browser extension or server relay |
| `vendor.ts` | Parses vendor list file; compares numbers; highlights missing |
| `csv.ts` | toCsv(): builds UTF-8 BOM CSV |
| `columns.ts` | Column definitions (fixed + common fields + other details) |
| `zip.ts` | toZip(): builds ZIP of renamed PDFs + CSV |
| `date.ts` | Date extraction from stamp text |
| `page-store.ts` | Temporary IndexedDB store for page images used in ZIP |
| `stamp-table.ts` | Results table: virtual scroll, inline edit, status badge, row actions |
| `sheet-view.ts` | Grid/sheet view of results; inline editing |
| `history-view.ts` | History tab: batch list, stats cards, search, per-batch CSV, save-all CSV |
| `error-panel.ts` | Banner for resumable errors (files left unread) |
| `odometer.ts` | Animated digit counter for the stat tiles |
| `row-window.ts` | Virtual scroll: renders only visible rows for large batches |
| `theme.ts` | Dark/light theme: ripple animation from click point |
| `stored-zip.ts` | Streams large ZIPs via IndexedDB to avoid memory spikes |
| `shcil-envelope.ts` | Parses the SHCIL QR payload envelope format |

---

## Deep-Dive: The Fallback Waterfall

`page-reader.ts → readPage()` runs these steps in order. Each step only runs if the previous one yielded no "strong" match (defined as: a match whose `from` is not `Code 128` and not `Data Matrix`, checked via `const strong = (m: Match) => m.from !== 'Code 128' && m.from !== 'Data Matrix'`).

---

### Step 0 — PDF Text Layer (runs before any image work)

**File:** `page-reader.ts` → `pageText()` + `readPage()`

**Trigger condition:** Always runs first, unconditionally, using `page.getTextContent()`.

**How it works:**
```typescript
// page-reader.ts → pageText()
const content = await page.getTextContent();
const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('');
// ocr=true when renderingMode === 3 (invisible OCR text added by a scanner app — trusted less)
const ocr = ops.fnArray.some((fn, k) => fn === OPS.setTextRenderingMode && ops.argsArray[k][0] === 3);
```

If the text layer has exactly one "trusted" match (non-OCR, with stamp_duty field present), **the page is returned immediately** — no rendering, no QR decode, no Tesseract. This is the fastest path and covers most clean scanned uploads from portal websites.

**What fails it:** Text layer is empty (a photo scan with no OCR), or the layer has OCR text (renderingMode 3), or the number is there but `stamp_duty` is missing.

---

### Step 1 — QR/Barcode Decode + `qr-grid` Layout Learning

**File:** `page-reader.ts` → `readPage()` passes array; `qr-decode.ts` does the decode; `qr-grid.ts` (`QrSpots`) learns positions.

**Trigger condition:**
```typescript
// page-reader.ts — the text layer either empty or incomplete
// Falls into the passes loop. First pass = 'QR area':
['QR area', async () =>
  (await Promise.all(scans.map((i) =>
    decode(new ImageData(new Uint8ClampedArray(i.data), i.width, i.height),
           'area', spots?.get())   // <-- passes known QR locations from qr-grid
  ))).flat()
]
```

The `spots?.get()` call returns the last two QR locations found in this batch. The decoder crops to those areas first, then tries the whole image. This means page 2 of the same vendor's folder reads 3× faster if page 1 found a QR.

**How it works under the hood:**
- `barcode-readers.ts` creates 1/2/4 ZXing WASM workers (the lane count the person chose).
- ZXing runs first. If it fails, ZBar is tried on the same image.
- The pass name sequence is: `QR area` (scan pixels), `300 dpi` (page drawn), `scan 2x` (scan enlarged 2×), `darkest colour` (coloured ink isolation for Telangana), `600 dpi` (high-res draw), `decoder` (own ZXing on greyscale).
- Low-DPI scans (≤250 dpi detected by comparing scan pixel size to page viewport size) skip the `600 dpi` pass — enlarging a blurry 200 dpi scan 3× adds nothing.

**QrSpots learning:**
```typescript
// qr-grid.ts
add(a: Area): void {
  // keeps at most 4 non-overlapping spots, most recent first
  this.spots = [a, ...this.spots.filter(s => !(overlaps))].slice(0, 4);
}
get(): Area[] { return this.spots.slice(0, 2); } // only last 2 passed to decoder
```

**SHCIL QR payload (`shcil-envelope.ts`):** SHCIL QR codes start with `ES01`. `codesToGathered()` calls `unwrapShcil()` which parses the binary envelope and returns structured `fields` (certificate_no, stamp_duty, parties, etc.) — no regex needed.

**What fails it:** QR is blurred, torn, covered by a watermark, or the scan is below 150 dpi. The `unreadQr` flag is set when codes are detected but cannot be parsed.

---

### Step 2 — QR URL Portal Fetch

**File:** `page-reader.ts` → inside the passes loop

**Trigger condition:**
```typescript
const egras = codes.find((c) => EGRAS.test(c.text))?.text;
// EGRAS = /^https?:\/\/egrashry\.nic\.in\//i
if (!found.some(strong) && egras && portal && !portalNote) {
  // No strong stamp number yet, but QR decoded to a Haryana e-GRAS URL
  found.push(...findMatches([{ text: await portal(egras), from: 'e-GRAS portal' }]));
}
```

`portal()` is injected from `engine.service.ts`. It chains requests one at a time (rate-limited to avoid flooding the government server) via `/api/egras?u=<url>` server relay, or via `viaExtension()` if the user has the browser extension installed (`egras-extension.ts`).

**What it fetches:** The soft copy PDF from the Haryana e-GRAS portal. `pdfText()` extracts its text, then `findMatches()` finds the certificate number.

**What fails it:** Government site is down, network offline (`cause = 'internet'`), or the relay `/api/egras` is not running.

---

### Step 3 — Quick Check (Early Exit for Agreement Pages)

**File:** `page-reader.ts` → after the `300 dpi` pass

**Trigger condition:**
```typescript
if (name === '300 dpi' && !codes.length && !textMatches.length) {
  const signs = (await decode(await at300(), 'look')).length;
  if (!signs) { quick = true; break; } // no code-like shapes anywhere → skip slow steps
}
```

`'look'` mode runs a fast scan for any code-like pattern. If nothing is found after the 300 dpi render, the remaining slow steps (600 dpi, decoder) are skipped. Agreement pages and cover sheets exit here in ~1 second instead of ~30 seconds. Status set to `why = 'no-code'`.

---

### Step 4 — Red-Ink Serial OCR (Traditional Paper)

**File:** `serial.ts` → `redInk()`, `artworkEnd()`, `findSerial()`; called via `serial.read` passed into `readPage()`

**Trigger condition:**
```typescript
// page-reader.ts — only when stampType === 'traditional' OR after all code passes fail
if (type !== 'traditional' && !codeMatches.length && !textMatches.length && !links && !cause) {
  const serial = await printed();
}
```

**How it works:**
1. `artworkEnd()` scans the upper half of the 300 dpi image for coloured rows >50% wide — this finds the decorative border of traditional stamp paper. The number is printed just below it.
2. `redInk()` isolates red/orange pixels (condition: `r > 110 && r - green > gap`) in a strip around that position. Run three times with `gap` values of 50, 35, 70 to handle faded or vivid ink.
3. The result is a black-on-white image of only red ink. If fewer than 800 red pixels are found (`MIN_RED`), it returns `null` immediately — no Tesseract call.
4. Tesseract reads the cropped image. `findSerial()` looks for patterns like `BB 522753`, `85AA 084001`, `B 460101` (regex: `(\d{1,2}) ?([A-Z]{1,2}) ?(\d{6})`). `inkLeft()` checks if ink exists just left of the first detected word — if so, the number is truncated and is not returned.
5. Status is always `Check` (printed numbers have no checksum).

---

### Step 5 — Manual Retry OCR (4-Crop Black-Text Pipeline)

**File:** `serial-reader.ts` → `SerialReader.readCertNumber()`

**Trigger condition:** User clicks "Retry OCR" button in the toolbar. Called by `engine.service.ts → retryAllOcr()` for every row with `status === 'No stamp found'`.

**How it works — the 4 crops:**

```typescript
// serial-reader.ts → readCertNumber()
const crops: [number, number][] = [
  [0.0, 0.40],  // top 40% — SHCIL layout (most states: TN, PB, AP, KA, KL, HP…)
  [0.70, 1.0],  // bottom 30% — some state layouts print number at bottom
  [0.40, 0.75], // middle section — Bihar / Haryana layouts
  [0.75, 1.0],  // bottom 25% — tightest bottom crop
];
```

For each crop:
1. Slice `page.data` vertically: `page.data.slice(y0 * width * 4, y1 * width * 4)`.
2. **Binarise:** For every pixel, if `(r+g+b)/3 < 140` AND `max(r,g,b) - min(r,g,b) < 60` → set black; else white. The brightness threshold of 140 (not 100) catches black text printed on pink/salmon backgrounds (Punjab BFL stamps).
3. Run Tesseract with `PSM.SPARSE_TEXT` and `user_defined_dpi: '300'`.
4. Run `normaliseOcrText()` on the result:
   - Strips spaces inside number runs: `"BR038163911 795424" → "BR038163911795424"`
   - In SHCIL `IN-XX...` numbers: replaces `O→0`, `C→0`, `B→8`, `I/l→1` in the digit section only
   - In Bihar `BR...` numbers: same substitutions, then trims to exactly 21 digits
5. Run `findMatches()` on the normalised text. If exactly one match → return it.
6. Run `extractIssuedDate()` on the same text to get the Certificate Issued Date.

**Character normalisation rules (all in `serial-reader.ts → normaliseOcrText()`):**

| OCR error | Fix applied | Why |
|---|---|---|
| `O` in digits | → `0` | Letter O looks like zero |
| `C` in digits | → `0` | Curved C looks like zero at low DPI |
| `B` in digits | → `8` | Letter B looks like eight |
| `I` or `l` in digits | → `1` | Capital I / lowercase l look like one |
| Space mid-number | Removed | Bihar numbers split across OCR word boundaries |

---

## "Show, Don't Just Tell": Live Browser & Code Inspection Guide

### Where History & Auto-Save Live

**IndexedDB database name:** `stamp-renamer` (version 1)

**Object stores:**

| Store | Key | Contents |
|---|---|---|
| `summaries` | `id` (UUID string) | Light `Summary` object: name, date, file count, renamed count, errors — shown in the History list |
| `batches` | `id` (UUID string) | Full `Batch` object: all `StampRow[]`, file list, removed list |

**How to inspect in DevTools:**
1. Open Chrome/Edge. Go to the app at `localhost:4200`.
2. Press `F12` → **Application** tab → **Storage** → **IndexedDB** → `stamp-renamer` → expand to see `summaries` and `batches`.
3. Click `summaries` → see one row per batch. Click `batches` → click any row → expand to see the full `rows` array with every `StampRow`.
4. The `id` field is a UUID. The `rows` array grows in real time during a run — refresh the store view by clicking it again while a batch is running.

**How to see the 2-second auto-save live:**
1. Start reading a batch.
2. In DevTools → **Application** → **IndexedDB** → `batches` → click your batch row.
3. Watch the `rows` array length. It grows every ~2 seconds as `saveSoon()` fires.
4. The source: `engine.service.ts`:
   ```typescript
   private saveSoon(): void {
     if (!this.saveTimer)
       this.saveTimer = window.setTimeout(() => void this.saveNow(), 2000); // SAVE_MS = 2000
   }
   ```
   `saveNow()` calls `history.save(batch)` which does an IndexedDB `put` on both stores in one transaction.

**Persistence guarantee:** Each batch calls `navigator.storage.persist()` at the start of `history.service.ts → begin()`. This requests the browser not to evict the data under storage pressure. Chrome shows a "Storage is persistent" indicator in DevTools → **Application** → **Storage**.

---

### How Resume & Duplicate Detection Work

#### Resume — signatureOf() and planResume()

**File:** `resume.ts`

`signatureOf()` creates a fingerprint of the file list using the cyrb53 hash algorithm:
```typescript
// resume.ts → signatureOf()
export function signatureOf(files: BatchFile[]): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of files.map((f) => `${f.path}:${f.size}`).sort().join('\n')) {
    // cyrb53 hash — fast, non-cryptographic, good distribution
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${files.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
```
The signature is stored with every batch. When new files are picked, `startStaged()` in `app.ts` calls `signatureOf()` on the new selection and looks for a match in `history.batches()`. A match triggers the "carry on?" prompt.

**How to trigger it live:**
1. Start a batch with a 10-file folder.
2. After 3 files, click Cancel.
3. Close the tab and reopen `localhost:4200`.
4. Pick the same folder again. The app shows "X is not finished — Resume?"

`planResume()` decides what to re-read:
```typescript
// resume.ts → planResume()
// Files matched by path first, then by name+size (handles folder moves)
// Pages already read successfully are kept; only canResume() rows get re-read
const again = (r: StampRow) => files.has(r.path) && (canResume(r) || changed.has(r.path));
const kept = b.rows.filter((r) => !again(r));
```
`canResume(r)` returns true for Error rows with causes like `timeout` or `portal` (temporary failures), not for `locked` or `notpdf` (permanent).

#### Duplicate Detection — finalise()

**File:** `batch.ts → finalise()`

```typescript
export function finalise(rows: StampRow[]): StampRow[] {
  const count = new Map<string, number>();
  for (const r of rows) if (r.number) count.set(r.number, (count.get(r.number) ?? 0) + 1);
  return rows.map((r) => {
    const dup = !!r.number && count.get(r.number)! > 1;
    const status: Status = dup ? 'Duplicate'
      : r.status === 'Duplicate' ? (r.readFrom === 'Edited' ? 'Edited' : 'Renamed')
      : r.status;
    // Renamed and Edited both go to renamed/; Check and others go to check/
    const newName = status === 'Error' ? ''
      : (status === 'Renamed' || status === 'Edited') && r.number
        ? `renamed/${r.number}.pdf`
        : `check/${stem(r.file)}_p${r.page}.pdf`;
    return { ...r, status, note, newName };
  });
}
```

`finalise()` runs on every `add()` call and every `edit()`. To show it live: upload two PDFs with the same stamp number. As soon as the second one is read, both rows instantly flip to `Duplicate` in the table.

---

### Worker Lanes & Performance

**File:** `engine.service.ts`

**Lane control:**
```typescript
// engine.service.ts → run()
lanes = await readers.lanes(this.lanes()); // e.g. this.lanes() = 2
// Creates 2 BarcodeReader decode functions, each backed by its own ZXing/ZBar WASM worker
await Promise.all(lanes.map(async (decode) => {
  for await (const job of jobs) await this.process(job, decode);
}));
```

**Memory cleanup:**
```typescript
// engine.service.ts → run() finally block
readers.close();   // terminates all ZXing/ZBar WASM workers
this.serial.close(); // terminates Tesseract WASM worker
// serial.close() sets this.closed = true and calls worker.terminate()
```

**How to show active workers in DevTools:**
1. Start a batch with 2 or 4 lanes.
2. DevTools → **Sources** tab → **Threads** panel (left sidebar). You will see:
   - Main thread
   - `barcode-worker` threads (1/2/4 depending on lane setting) — these are the ZXing/ZBar WASM workers
   - `pdf.js worker` thread
   - `tesseract-worker` thread (after first OCR retry)
3. After the batch finishes, check **Threads** again — `barcode-worker` and `tesseract-worker` are gone (`.terminate()` was called).
4. DevTools → **Network** tab → filter by `wasm` — you'll see `zxing.wasm` and `zbar.wasm` loaded on first run, then served from cache.

**Performance numbers from comments in `resume.ts`:**
```
Golden run, 751 pages (Dec 2026):
  1 lane:  14 min 19 s, ~0.7 GB RAM, 104% CPU
  2 lanes:  8 min 27 s, ~1.3 GB RAM, 185% CPU  ← default
  4 lanes:  7 min 54 s, ~2.1 GB RAM, 357% CPU
```

---

## "If Someone Asks…" — Question-to-Code Quick Reference

| Question | File | Function | UI / DevTools proof |
|---|---|---|---|
| **Where is the history stored, and what happens if browser data is cleared?** | `history.service.ts` | `open()` creates `indexedDB.open('stamp-renamer', 1)` with stores `summaries` and `batches` | DevTools → Application → IndexedDB → `stamp-renamer`. Clearing "Site data" in browser settings deletes all history permanently. The CSV files you saved externally are not affected. |
| **Why did this stamp get marked as 'Check' instead of 'Renamed'?** | `page-reader.ts`, `batch.ts` | `readPage()` returns `status: 'Check'` for: (1) Code 128 barcode only (`partial = 'Only the certificate number'`), (2) OCR text layer only (`'Read from the scan app's OCR text only'`), (3) text says one number, QR says another, (4) `numberProblem()` in `batch.ts` returns a reason when person edits | Filter to "To check" in the tile cards, click a row, check the **Note** column — it names the exact reason. |
| **How does the app know which regex to use for SHCIL vs Bihar vs Kerala?** | `readers/systems.ts` | `SYSTEMS` array — each entry is an object `{ name, numberType, find(g: Gathered): Found[] }`. `findMatches()` in `match.ts` loops all SYSTEMS and collects every match. | Open `src/app/readers/systems.ts`. Each system is one entry. SHCIL uses `/IN-([A-Z]{2})\d{14}[A-Z]/g`. Bihar uses `/\bBR\d{21}\b/g`. Kerala checks for the label `'e-Stamp Serial Number:'`. Haryana needs `'GRN No'` to be present. No per-state switch statement exists — the patterns are self-selecting. |
| **Why did 'Retry OCR' find a number that the initial scan missed?** | `serial-reader.ts` | `readCertNumber()` | The initial scan uses ZXing/ZBar on the QR code only. Retry OCR renders the page at 300 dpi, crops 4 regions, binarises (removes background colour), and runs Tesseract on the printed text below the QR — a completely different data source. The QR may be blurred but the printed text underneath it is still legible. Show this in DevTools → Network → after clicking Retry OCR, watch for `tesseract-core.wasm` (loaded once) and worker recognition calls. |
| **Where does the ZIP get built without crashing the browser on huge folders?** | `export/zip.ts` + `export/stored-zip.ts` + `export/page-store.ts` | `toZip()` uses `StoredZip` + `pageStore()` | `StoredZip` (stored-zip.ts) writes the ZIP byte-by-byte without holding all files in memory — it references files on disk via `Blob` pointers. `pageStore()` writes cut pages to the browser's private file system (`navigator.storage.getDirectory()`), not RAM. Each chunk is at most 32 MB (`LOT = 32e6`). DevTools → Application → Storage → File System shows the temporary `zip-<timestamp>-<uuid>` folder while exporting. It is auto-deleted 30 minutes after the ZIP download. |
| **Why does the same QR fail on some pages but work on others in the same file?** | `page-reader.ts` | `embeddedImages()`, the passes loop | A multi-page PDF can have pages at different scan DPIs. The embedded image extraction (`embeddedImages()`) reads the scan at its native resolution. The 2× enlargement pass upscales images ≤4300 px wide. Pages where the QR sits under a watermark or was printed at <100 dpi will fail all code passes. |
| **What happens if two pages in a batch are manually edited to the same number?** | `batch.ts` | `editNumber()` → `finalise()` | `editNumber()` sets `status: 'Edited'`. `finalise()` runs immediately after any edit via `engine.edit()`. It counts occurrences of every number and sets `status: 'Duplicate'` on both. The person sees both rows turn to Duplicate instantly. `newName` is set to `check/...` for the duplicate. |
| **How does the timer know to freeze during Pause?** | `engine.service.ts`, `app.ts` | `pause()` sets `progress.paused = true` and records `_pausedAt = Date.now()`. `resumeProcessing()` shifts `startedAt` by the paused duration. The interval in `app.ts` constructor only calls `this.now.set(Date.now())` when `!p.paused`. | In DevTools → Sources → pause on `resumeProcessing()`. Inspect `_pausedAt` and the `startedAt` before and after. The difference equals the pause duration in ms. |
| **How does the app handle a PDF with JPEG 2000 / JBIG2 compression?** | `page-reader.ts` | `openPdf()` → `getDocument({ wasmUrl: '/pdfjs/wasm/' })` | JPEG 2000 and JBIG2 are decompressed by WASM decoders shipped at `/pdfjs/wasm/`. Without them, `page.render()` would draw blank. The `wasmUrl` option tells PDF.js where to find `openjpeg.wasm` and `jbig2dec.wasm`. DevTools → Network → filter `wasm` — you'll see these loaded on first encounter of such a PDF. |
| **What is the `Seen before` warning and when does it fire?** | `history.service.ts`, `engine.service.ts` | `seenBefore()` in `history.service.ts`; called by `withSeen()` in `engine.service.ts` on every `add()` and `edit()` | At the start of each batch, `pastNumbers()` loads every number from all previous batches into a `Map<string, PastScan[]>`. As each page is read, `seenBefore()` looks up its number. If found in a *different* scan (different path, or same path but different size), it sets `r.seen = "Already in BFL-PB, 22 Dec"`. The yellow "Seen before" tile shows the count. It is a warning only — it never changes the status. |

---

## Real-World Guardrails & Edge-Case Playbook

---

### 1. Duplicate Stamp & Filename Collision Guardrails (`batch.ts`)

**The Risk:** A user drops the same folder twice, uploads a multi-page PDF where two pages hold the same stamp, or two separate files from different vendors resolve to the same certificate number. Without a guardrail, two files would be silently written to `renamed/IN-KA86100058279521J.pdf` and one would overwrite the other.

**Exact Code Logic:**

`finalise()` in `batch.ts` runs after every page is added (`engine.service.ts → add()`) and after every edit (`engine.service.ts → edit()`). It counts occurrences of every number:

```typescript
// batch.ts → finalise()
const count = new Map<string, number>();
for (const r of rows) if (r.number) count.set(r.number, (count.get(r.number) ?? 0) + 1);
return rows.map((r) => {
  const dup = !!r.number && count.get(r.number)! > 1;
  const status: Status = dup ? 'Duplicate'
    : r.status === 'Duplicate' ? (r.readFrom === 'Edited' ? 'Edited' : 'Renamed')
    : r.status;
  const newName = status === 'Error' ? ''
    : (status === 'Renamed' || status === 'Edited') && r.number
      ? `renamed/${r.number}.pdf`
      : `check/${stem(r.file)}_p${r.page}.pdf`;
  return { ...r, status, note, newName };
});
```

**What this means in practice:**
- If 3 pages share the same number, all 3 become `Duplicate`. The ZIP puts all 3 in `check/` (not `renamed/`), so nothing is lost.
- If a person manually edits a row's number to match an existing one, `finalise()` runs immediately and both rows flip to `Duplicate`.
- There are **no filename suffixes** like `_dup2`. Duplicates always go to `check/` with their original filename and page number (`check/BFL-PB_p3.pdf`), which is unique.
- The `ZIP export` in `zip.ts` has an additional filename deduplication layer: `while (names.has(n)) n = name.replace(/\.pdf$/, ` (${++k}).pdf`)` — this handles the rare case where two different stamps in `check/` produce the same `check/` path.

**How to show it live:**
1. Upload any PDF that has two identical stamp pages (photocopy of same stamp).
2. As soon as the second page is read, both rows instantly turn to **Duplicate** in the table.
3. Click the **Duplicates** tile to filter. Check the **New file name** column — both say `check/...`, not `renamed/`.
4. DevTools → Application → IndexedDB → `batches` → your batch → expand `rows` → find both rows, confirm `status: "Duplicate"` and `newName: "check/..."`.

---

### 2. Low-Confidence & "Check" Status Guardrails (`page-reader.ts` & `serial-reader.ts`)

**The Risk:** OCR and QR readers make errors. Auto-renaming a file to a wrong number is worse than leaving it unread — a stamp paper incorrectly named to a different certificate number creates legal risk.

**Every condition that forces `Check` status:**

| Trigger | File | Exact condition |
|---|---|---|
| Code 128 barcode only (no QR) | `page-reader.ts` | `code.from === 'Code 128'` → `partial = 'Only the certificate number (barcode)'` → `status: 'Check'` |
| Bihar Data Matrix beside e-Stamp QR | `page-reader.ts` | `code.from === 'Data Matrix' && (unreadQr \|\| /Bihar/.test(text))` → `partial` set → `Check` |
| Text layer says one number, QR says another | `page-reader.ts` | `if (code && code.number !== trusted.number)` → `status: 'Check', note: 'Text says X, code says Y'` |
| OCR text layer only (scanner app text, renderingMode 3) | `page-reader.ts` | `textMatches.length === 1` with no code match → `result(textMatches[0], 'Check', 'Read from the scan app's OCR text only')` |
| Traditional paper printed number | `page-reader.ts` / `serial.ts` | `readSerial()` returns a number → always `status: 'Check'` — printed numbers have no checksum |
| Person edits a number with a format problem | `batch.ts` | `numberProblem()` returns a reason string → `status: 'Check'` in `editNumber()` |
| Retry OCR finds a number | `serial-reader.ts` | `readCertNumber()` returns a number → `status: 'Check', readFrom: 'OCR retry'` — always requires human confirmation |
| Multiple stamp numbers on one page | `page-reader.ts` | `codeMatches.length > 1` → `status: 'Check', note: 'N stamp numbers on one page'` |

**The OCR ambiguity problem in detail:**

`normaliseOcrText()` in `serial-reader.ts` applies deterministic character fixes — it does **not** use Tesseract confidence scores. This is intentional: a substitution like `O→0` applied to `IN-KA...` is always correct (the state code is always 2 letters, the rest always digits). For Bihar `BR...` numbers, the body is normalised then trimmed to exactly 21 digits. If after normalisation the result matches no known pattern, `findMatches()` returns empty and the row stays `No stamp found`.

**How to show it live:**
1. Find a row marked `Check`. Its **Note** column says the exact reason (e.g. "Only the certificate number (barcode); other fields missing").
2. To show the QR-vs-text mismatch: open DevTools → Sources → set a breakpoint in `page-reader.ts` at the line `if (code && code.number !== trusted.number)`. Reload with a stamp that has both a text layer and a QR.
3. For OCR retry: click **Retry OCR** on a `No stamp found` row. If it finds a number, the row becomes `Check` (never auto-Renamed). The **Note** says "Read by OCR from printed text; compare with the stamp".

---

### 3. Crash, Refresh & Tab-Close Recovery (`resume.ts`, `history.service.ts`, `page-store.ts`)

**The Risk:** A user is 300 pages into a 500-page batch. The browser crashes or they accidentally close the tab. All progress is lost and they have to start over from page 1.

**How it is prevented:**

**Auto-save every 2 seconds:**
```typescript
// engine.service.ts
const SAVE_MS = 2000;
private saveSoon(): void {
  if (!this.saveTimer)
    this.saveTimer = window.setTimeout(() => void this.saveNow(), SAVE_MS);
}
```
`saveNow()` calls `history.save(batch)` which does an atomic IndexedDB write of both the `summaries` and `batches` stores in one transaction. At most 2 seconds of work is ever lost.

**File fingerprinting with `signatureOf()`:**
```typescript
// resume.ts → signatureOf()
// cyrb53 hash of "path:size" for every file, sorted, joined
export function signatureOf(files: BatchFile[]): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of files.map((f) => `${f.path}:${f.size}`).sort().join('\n')) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${files.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
```
The signature is stored with the batch. When the user picks a folder again, `app.ts → startStaged()` calls `signatureOf()` on the new selection and finds the matching saved batch. No file contents are re-read to do this.

**Smart resume with `planResume()`:**
```typescript
// resume.ts → planResume()
// Files matched by path first, then by name+size (handles folder moves)
const again = (r: StampRow) => files.has(r.path) && (canResume(r) || changed.has(r.path));
const kept = b.rows.filter((r) => !again(r)); // already-read pages are kept as-is
```
Only pages with `canResume(r) === true` are re-read. `canResume` returns true for `Error` rows with causes `internet`, `reader`, `portal`, `moved`, `other` — and false for `locked` and `notpdf` (permanent failures not worth retrying).

**IndexedDB layout:**
- Database: `stamp-renamer` (version 1)
- Store `summaries` — keyPath `id` — one `Summary` per batch (light, shown in History list)
- Store `batches` — keyPath `id` — one full `Batch` per batch (all `StampRow[]`)

**How to show it live:**
1. Start reading a large folder (20+ files).
2. After ~5 files, force-close the tab (Ctrl+W or close button — do not click Cancel).
3. Reopen `localhost:4200`. The "X is not finished — Resume?" banner appears immediately.
4. Before resuming: DevTools → Application → IndexedDB → `stamp-renamer` → `batches` → click your batch. Expand `rows` and count — only the pages read before close are there.
5. Click Resume, pick the same folder. Watch the table: already-read rows appear instantly (from IndexedDB), and reading continues from the first unread page.

---

### 4. Browser Memory & Large-Folder Crash Protection (`engine.service.ts`, `stored-zip.ts`, `zip.ts`)

**The Risk:** Processing 500 high-DPI PDFs means rendering hundreds of full-page images at 300 dpi (each ~12 MB). Holding them all in RAM would crash a tab well before 50 pages. Building a ZIP of 500 files in memory is similarly impossible.

**How concurrent page processing is capped:**

```typescript
// engine.service.ts → run()
lanes = await readers.lanes(this.lanes()); // 1, 2, or 4
await Promise.all(lanes.map(async (decode) => {
  for await (const job of jobs) await this.process(job, decode);
}));
```

Each lane is one ZXing/ZBar WASM worker. With 2 lanes (default), at most 2 pages exist in memory at once. The `at300()` helper renders the page once and returns copies:
```typescript
// page-reader.ts
const at300 = async () => {
  const d = await (drawn300 ??= render(page, 300));
  return new ImageData(new Uint8ClampedArray(d.data), d.width, d.height); // copy
};
```
After the last pass uses the image, `canvas.width = canvas.height = 0` immediately releases the GPU bitmap. PDF.js frees the page's images after `release()` calls `task.destroy()`.

**Worker cleanup after a run:**
```typescript
// engine.service.ts → run() finally block
readers.close();     // terminates all ZXing/ZBar WASM workers → frees WASM heap
this.serial.close(); // terminates Tesseract worker → frees 40 MB WASM heap
```
In `serial.ts`: `close()` calls `worker.terminate()` and sets `this.worker = undefined`. The GC can then reclaim the WASM memory.

**ZIP export memory protection:**

`StoredZip` in `stored-zip.ts` never holds more than one file in memory at a time. Each file is added as a `Blob` reference — the browser keeps it on disk or in its own cache, not in the JS heap. For multi-page PDFs, `pageStore()` in `page-store.ts` writes cut pages to the browser's **Origin Private File System** (`navigator.storage.getDirectory()`), 32 MB at a time (`LOT = 32e6`). The ZIP points to those files by reference. Result: a 500-file ZIP uses ~32 MB peak RAM regardless of total size.

**How to show it live:**
1. Press `Shift+Esc` in Chrome → Task Manager. Note the tab's memory before starting.
2. Start a large batch (50+ files). Watch memory — it rises slightly as workers load, then stays flat (not proportional to file count).
3. After the batch finishes, check memory again — it drops as `readers.close()` runs. The tab's memory should be nearly the same as before the run.
4. DevTools → Sources → Threads panel: during a run you see `barcode-worker` threads. After it finishes, they are gone.

---

### 5. Corrupted, Encrypted & Non-Stamp File Guardrails

**The Risk:** A folder of 300 stamps contains 3 password-locked PDFs, 2 Excel files, and 1 corrupted 0-byte file. Without guardrails, the first bad file crashes the whole batch.

**How the batch runner isolates failures:**

Each file's work is isolated inside `jobs()` and `process()` in `engine.service.ts`. A failure in one file never touches the others:

```typescript
// engine.service.ts → jobs() — file-level guard
try {
  task = openPdf(new Uint8Array(await file.arrayBuffer()));
  pdf = await inTime(task.promise);
  if (!pdf.numPages) throw new Error('it has no pages');
} catch (e) {
  void task?.destroy().catch(() => {});
  const cause = causeOf(e);  // → 'locked' | 'damaged' | 'notpdf' | 'other'
  yield { seq, base, cause, error: cause === 'locked'
    ? 'Password-protected PDF'
    : `PDF could not be opened: ${(e as Error)?.message}` };
  continue; // ← moves to the next file; nothing crashes
}
```

`causeOf()` in `errors.ts` classifies every exception:

| Exception | `cause` value | Resume? | Note shown |
|---|---|---|---|
| `PasswordException` | `locked` | No | "Password-protected PDF" |
| `InvalidPDFException` or "no pages" | `damaged` | No | "Damaged or empty PDF" |
| `NotFoundError` / `NotReadableError` | `moved` | Yes | "File moved or changed" |
| Network/fetch failure | `internet` | Yes | "Internet dropped while reading" |
| Non-PDF extension | `notpdf` | No | "Not a PDF" |
| Worker crash | `reader` | Yes | "The reader stopped working" |

**The `inTime()` timeout:**
```typescript
// engine.service.ts
const STUCK_MS = 4 * 60_000; // 4 minutes
async function inTime<T>(work: Promise<T>): Promise<T> {
  const stuck = new Promise<never>((_, fail) =>
    window.setTimeout(() => fail(new ReaderStopped('The PDF reader stopped answering')), STUCK_MS));
  return Promise.race([work, stuck]);
}
```
A page that hangs for 4 minutes is classified as `cause: 'reader'` and can be resumed. It never blocks the other pages.

**Non-PDF files:** `jobs()` checks the filename extension before attempting `openPdf()`:
```typescript
if (!/\.pdf$/i.test(file.name)) {
  yield { seq, base, error: 'Not a PDF', cause: 'notpdf' };
  continue;
}
```
Excel, images, and Word files get an `Error` row immediately with no attempt to open them.

**How to show it live:**
1. Add a text file (rename it `.pdf`) to your stamp folder. Run the batch. That file appears as a red **Error** row with note "Not a PDF".
2. The rest of the batch continues reading normally — the bad file is a one-row error, not a crash.
3. DevTools: open the console while a batch runs. No unhandled promise rejections appear even when files fail — all errors are caught and stored as rows.

---

### 6. External Portal & Network Failure Guardrails (QR URLs & Haryana e-GRAS)

**The Risk:** A stamp's QR code links to `egrashry.nic.in` (the Haryana government portal). If the portal is down, times out, or the browser extension is not installed, the app must not hang forever — and must not mark the page as Error when the stamp is otherwise readable.

**How the portal call is guarded:**

```typescript
// page-reader.ts → inside the passes loop
const egras = codes.find((c) => EGRAS.test(c.text))?.text;
// EGRAS = /^https?:\/\/egrashry\.nic\.in\//i

if (!found.some(strong) && egras && portal && !portalNote) {
  try {
    found.push(...findMatches([{ text: await portal(egras), from: 'e-GRAS portal' }]));
    portalNote = 'Read from the e-GRAS portal soft copy';
  } catch (e) {
    portalNote = `e-GRAS portal could not be read: ${(e as Error).message}`;
    cause = navigator.onLine ? 'portal' : 'internet';
    // ← does NOT throw; loop continues to next pass
  }
}
```

The `portal()` function is a chained promise in `engine.service.ts` — requests go one at a time with a 500 ms gap to avoid flooding the government server. It calls the browser extension (`egras-extension.ts → viaExtension()`) if available, otherwise the local relay `/api/egras?u=<url>`.

**Extension check in `egras-extension.ts`:**
```typescript
export function hasExtension(): boolean {
  return typeof (window as any).__egrasReady === 'function';
}
export async function viaExtension(url: string): Promise<Uint8Array> {
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('Extension did not respond')), 10_000);
    (window as any).__egrasReady(url, (data: ArrayBuffer) => { clearTimeout(timer); ok(new Uint8Array(data)); });
  });
}
```
A 10-second timeout on the extension call. If the extension is missing or unresponsive, it falls back to the server relay. If the relay also fails, the `catch` block records the reason in `portalNote` and sets `cause = 'portal'`. The page keeps reading — the remaining passes (text layer, serial OCR) still run.

**What the user sees:**
- If the portal is down: row gets `No stamp found` with `why = 'portal'`. The "Why no stamp found" section above the table shows "The Haryana government site did not answer — Can resume later". The row is resumable: when the portal is back, clicking Resume re-fetches only those pages.
- `cause = 'internet'` when `navigator.onLine` is false — Resume re-fetches when connection is restored.
- `cause = 'portal'` when online but the government server failed — Resume re-fetches when the site is back.

**DOQFY's own QR is filtered out:**
```typescript
// page-reader.ts
const DOQFY = /doqfy\.in/i;
const seen = all.filter((c) => !DOQFY.test(c.text)); // DOQFY QR always excluded
```
Doqfy adds its own QR to processed stamps (a link back to the Doqfy platform). This is filtered before `findMatches()` so it never accidentally names a page. Only the original issuer's code counts.

**How to show it live:**
1. Disconnect from the internet while reading a Haryana batch. Some rows will show `No stamp found` with the "Internet dropped" reason in the "Why" row above the table.
2. Reconnect. Click **Resume**. The portal pages are re-fetched. Rows that were `No stamp found` become `Renamed`.
3. DevTools → Network tab → filter by `egras` — you will see the relay calls to `/api/egras?u=...` with their response times. A timeout shows as a failed (red) request.

