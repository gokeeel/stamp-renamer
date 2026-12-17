# Stamp Renamer Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static Angular site, deployed on Vercel, that reads every page of the PDFs dropped into it,
finds each stamp's unique number, shows it in a table and a sheet view, and exports CSV, XLSX, or a ZIP
of the files renamed by number. Everything runs in the browser.

**Architecture:** Pure-TS readers (one pattern table plus a SHCIL unwrapper) are fed by a Web Worker.
The worker reads each page's text layer first, then barcodes at increasing effort. An Angular signal
store holds the rows. The export functions build files on demand.

**Tech Stack:** Angular 22 (standalone, signals, Vitest), pdfjs-dist 5, zxing-wasm 3 (reader),
pdf-lib, exceljs, fflate, Bootstrap 5.3, Boxicons, @fontsource/poppins.

**Spec:** `docs/design.md`

## Global Constraints

- No network calls at run time except to the site's own origin.
  - CSP: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:;
    img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'`.
- The zxing `.wasm` is served from `/zxing/` and loaded with `prepareZXingModule({ overrides: { locateFile } })`.
- The pdf.js worker is self-hosted.
- No real stamp data in the repo: tests use synthetic strings, and samples stay in `../samples - all states/`.
- **Colours:** `--theme-color #612E86`, `--theme-color-dark #4a2165`, header fill `#F0EBF3`, border `#E8ECF3`,
  background `#f6f8fb`.
  - Status colours: completed `#1c8c12` on `rgba(38,188,25,.1)`; progress `#ff9800` on `rgba(255,152,0,.15)`;
    rejected `#e15e35` on `rgba(225,94,53,.15)`.
- **Font:** Poppins. **Buttons:** radius `0.5rem`, weight 500.
- **File names:** `<number>.pdf` only. GRN is never used as a name.
- **Statuses:** `Renamed` · `Duplicate` · `Check` · `No stamp found` · `Error`.
- **ZIP layout:** `stamp-list.csv`, `renamed/<number>.pdf`, `check/<original-name>_p<N>.pdf`.

## Review Focus

1. **A 105 MB, 200-page PDF:** memory stays flat (one page canvas at a time) and the UI stays responsive.
2. **A corrupt QR or corrupt PDF:** it becomes one Error or No-stamp row, never a crashed batch.
3. **Non-PDF files in the folder** (`Thumbs.db`, `.xlsx`, `.jpg`): a row reading "Not a PDF", skipped.
4. **The same PDF selected twice:** both copies are Duplicate and neither is renamed.
5. **Two different stamp numbers on one page:** status Check, never a silent pick.

---

### Task 1: Scaffold, styling base, security headers

**Files:**
- Create: the Angular workspace in `portal version/` (`ng new portal --directory . --style=scss --ssr=false`)
- Create: `vercel.json`, `.gitignore`, `public/zxing/` (wasm copied by a `postinstall` script),
  `src/styles.scss` (DOQFY tokens)
- Steps:
  1. `npm i pdfjs-dist zxing-wasm pdf-lib exceljs fflate bootstrap boxicons @fontsource/poppins`.
  2. `ng build` succeeds; `ng test` runs.
  3. `git init`, then commit.

### Task 2: Readers: SHCIL unwrapper and pattern table

**Files:** `src/app/readers/shcil-envelope.ts`, `systems.ts`, `match.ts`, plus `*.spec.ts` for each.

**Interfaces (produces):**
```ts
export type NumberType = 'Certificate No.' | 'Receipt No.';
export type Source = 'Text' | 'OCR text' | 'QR' | 'Code 128' | 'Code 39';
export interface Gathered { text: string; from: Source }
export interface Match { system: string; number: string; numberType: NumberType; state: string;
                         fields: Record<string, string>; from: Source }
export async function unwrapShcil(qr: string): Promise<string>        // ES01BG… -> "CODE:value" lines; throws if malformed
export const SYSTEMS: System[]                                        // the pattern table (design §5)
export function findMatches(g: Gathered[]): Match[]                  // every system hit, deduped by number
```
- [ ] **Tests first** (synthetic data; gzip is built in the test with `CompressionStream`):
  - `unwrapShcil` decodes `lines` and `java-map` envelopes; it throws on `ES01BG!!notbase64`.
  - `findMatches` returns:
    - SHCIL `IN-KA12345678901234Y` with state KA and duty from code `28`;
    - Kerala serial (18 digits) and its amount;
    - Bihar `BR` + 21 digits and the amount from `|`-field 2;
    - Jharkhand receipt from text `Receipt Number : 00109f1effc73b7cb41b`, and from QR
      `00109f1effc73b7cb41b-Date:…-Amount:120-…`, typed `Receipt No.`;
    - Haryana from `Certificate No. R0B2026L621 … GRN No. 162964987` → `R0B2026L621`;
    - Haryana: no match when there is no `GRN` on the page;
    - Code 39 `162964987` (digits only) → no match;
    - two different SHCIL numbers → two matches.
- [ ] Run the tests (FAIL) → implement → run (PASS) → commit.

### Task 3: Image clean-up

**Files:** `src/app/engine/image.ts` + spec.

**Produces:** `toGrey(img: ImageData): Uint8ClampedArray`, `boxBlur(g, w, h): Uint8ClampedArray`,
`otsuThreshold(g): number`, `upscale2x(g, w, h)`, `rgba(g, w, h, threshold?): ImageData`

- [ ] Tests: `otsuThreshold` on a 50/50 split of values 20 and 220 returns a value in [20, 220); a uniform image doesn't throw.
- [ ] FAIL → implement → PASS → commit.

### Task 4: Page reader, batch rules, worker

**Files:** `src/app/engine/page-reader.ts`, `batch.ts` (+ spec), `engine.worker.ts`, `engine.service.ts`

**Produces:**
```ts
export type Status = 'Renamed' | 'Duplicate' | 'Check' | 'No stamp found' | 'Error';
export interface StampRow { id: number; file: string; path: string; page: number; pages: number;
  number: string; numberType: NumberType | ''; system: string; state: string; readFrom: Source | '';
  status: Status; note: string; newName: string; fields: Record<string, string> }
export function finalise(rows: StampRow[]): StampRow[]   // duplicates + newName, pure
// worker messages: in {files: File[]}; out {type:'row', row} | {type:'progress', file, page, pages} | {type:'done'}
```
- [ ] Tests on `finalise`:
  - the same number on 2 rows → both `Duplicate` with an empty `newName`;
  - a unique `Renamed` row → `newName = <number>.pdf`;
  - `Check` keeps its `newName`;
  - `No stamp found` → `check/<file>_p<N>.pdf`.
- [ ] FAIL → implement → PASS.
- [ ] Implement the page reader as in design §5:
  - text layer, detecting mode 3 through the `setTextRenderingMode` operator;
  - then 300 → 600 → 600 blur + black/white with `readBarcodes(imageData, {formats:['QRCode','Code128','Code39'], tryHarder:true})`;
  - release each canvas after use.
- [ ] Implement the worker and service:
  - non-PDF files → an Error row "Not a PDF";
  - a PDF that won't open → an Error row with the reason.
- [ ] Commit.

### Task 5: Exports

**Files:** `src/app/export/csv.ts`, `xlsx.ts`, `zip.ts` + specs

**Produces:** `toCsv(rows): string`, `toXlsx(rows): Promise<Blob>`, `toZip(rows, files: Map<string, File>): Promise<Blob>`

- [ ] Tests:
  - CSV quotes `,` `"` and newlines, starts with a BOM for Excel, and has one column per field key
    (union of keys);
  - ZIP from 1 synthetic 2-page PDF (made with pdf-lib in the test) with rows Renamed p1 and
    No-stamp p2 → entries `stamp-list.csv`, `renamed/<n>.pdf`, `check/x_p2.pdf`, and each PDF entry
    has 1 page.
- [ ] FAIL → implement → PASS → commit.

### Task 6: UI

**Files:** `src/app/app.ts|html|scss`, `src/app/ui/upload/`, `summary/`, `stamp-table/`, `sheet-view/`,
`page-preview/`, `src/app/state/stamps.store.ts`

- **Header:** DOQFY wordmark plus "Stamp Renamer", breadcrumb `Dashboard >> Stamp Renamer`.
- **Upload:**
  - a drop zone that accepts folders (walking `webkitGetAsEntry`), "Choose folder" (`webkitdirectory`)
    and "Choose files" (multiple);
  - a progress bar showing file, page, pages and elapsed time;
  - `beforeunload` warns while running.
- **Summary tiles:** Pages · Renamed · Duplicates · Check · No stamp · Errors.
- **Table:**
  - filters: State, Status, Read from, and a number search;
  - columns: # · Number · Type · System · State · Duty · Issued · File · Page · Read from · Status
    (badge) · 👁;
  - the 👁 renders that page into the side panel.
- **Sheet view button:** a grid with A, B, C… column letters and 1, 2, 3… row numbers, every field as
  a column, and cells you can select.
- **Export menu:** CSV · XLSX · ZIP. The ZIP is named `<folder>-renamed-YYYY-MM-DD.zip`.
- [ ] `ng build` passes; commit.

### Task 7: Golden comparison and browser test

- [ ] The Python renamer writes `../samples - all states/_golden.csv` (file, page, number). This is a
  scratch script, not committed.
- [ ] `ng serve`. In Chrome:
  1. upload the sample folder;
  2. export CSV;
  3. compare it with a script: every golden number must be present, and any extra is reviewed;
  4. check the sheet view, preview, XLSX and ZIP;
  5. check the 105 MB file;
  6. check `_expect_unreadable`.
- [ ] Fix any mismatch with a failing test first.

### Task 8: Deploy

- [ ] Push to the user's GitHub repo (once given) and connect it to Vercel, or `vercel deploy`.
- [ ] Smoke-test the live URL and confirm the CSP blocks nothing needed.
