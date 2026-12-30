# Stamp Renamer — Complete Guide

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
