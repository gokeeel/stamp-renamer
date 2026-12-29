# DOQFY Stamp Renamer — Portal Version: Design

Date: 2026-12-17 · Status: draft for approval

## 1. Intent

The inward team receives e-Stamp scans and vendor PDFs named `1, 2, 3…`. To check a batch against the
vendor's certificate list they open files one by one, which takes hours. The `.exe` renamer works, but
office PCs block unapproved programs. This portal does the same job in a web page: no install, no admin
password.

**Success:** someone opens the site, drops a folder in, and within a few minutes has a table of every
stamp's number, the duplicates flagged, and a ZIP of the files renamed by number.

## 2. Goals, non-goals, anti-goals

**Goals**
- Read every page of every PDF. A PDF can hold 1 stamp or 200.
- One row per stamp page: its unique number, plus every other field its code holds.
- Flag duplicates (the same number on two or more pages).
- The table view is the main view; a spreadsheet-style view sits behind a button.
- Export as CSV, or a ZIP of the CSV plus the renamed files (one PDF per stamp, named `<number>.pdf`).
- Bulk input: drag and drop, choose a folder (sub-folders included), or choose many files.
- DOQFY's look: purple `#612E86`, Poppins, Bootstrap 5.3, Boxicons.

**Non-goals (this version)**
- Any backend or storage. Supabase comes later, as its own design.
- Missing-stamp detection: number sequences aren't reliable.
- General OCR, signature verification. (Traditional stamp paper: only its red printed serial number is read, always as Check.)
- Renaming files on the PC. Browsers can't; the ZIP carries the renamed copies.

**Anti-goals: the build fails if any of these happen, even if it "works"**
- A stamp's bytes leave the browser. (One exception, by request: a Haryana stamp's QR holds only an e-GRAS link.
  The page sends that link, never the scan, to `api/egras.ts`, which fetches the official soft copy from
  egrashry.nic.in and passes the PDF back unchanged. It accepts only e-GRAS stamp-report links, checks every
  redirect, fetches one at a time with a pause, and stores and logs nothing. e-GRAS refuses cloud servers, so
  on the live site the optional browser extension in `extension/` fetches the same link from the inward
  computer's own connection instead; the page uses it whenever it is installed.)
- A wrong number ends up in a file name without being flagged.
- The original files get changed.

## 3. Constraints

- **Hosting:** Vercel, as a static site (testing approved by DOQFY). Vercel functions can't accept large
  uploads anyway: the limit is about 4.5 MB, and the Jharkhand file is 105 MB.
- **Real files to handle:** up to 105 MB and 200 pages; phone scans of about 79 dpi; 400-sheet batches.
- **Browser:** current Chrome or Edge on Windows.
- **No calls to other sites at run time:** fonts, icons, the QR-reader engine and the PDF engine are all
  served from our own site. The CSP blocks everything else.
- **Real stamps stay out of git.** Samples live in `../samples - all states/`, outside the repo.

## 4. Approaches

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | **Browser only.** Angular static site; all processing in the browser. | Private, free, no file-size limits. Results aren't shared or kept. | **Chosen** |
| B | A + Supabase for results or PDFs | Shared access and history; costs, logins, data on a third party | Later, separate design |
| C | Render (Python server) does the processing | Reuses the Python code. Sleeps when idle; little memory; every file must be uploaded | Rejected: the browser already does this |

## 5. Architecture

```
portal version/                      Angular 22, standalone components, signals
├─ src/app/
│  ├─ readers/          pure TS, no Angular (unit-tested)
│  │   systems.ts        THE pattern table: one row per issuing system
│  │   shcil-envelope.ts unwraps ES01BG QR codes into CODE:value text
│  │   match.ts          gathered texts -> best match (number, type, fields)
│  ├─ engine/
│  │   page-reader.ts    one page -> text-layer readers -> barcode passes -> StampRow
│  │   image.ts          greyscale, 2x bicubic, Otsu black/white on ImageData
│  │   engine.service.ts reads 2-4 pages at once (one lane per CPU pair), rows kept in file order
│  │   barcode.worker.ts one Web Worker per lane: zxing + image cleanup off the main thread
│  ├─ export/
│  │   csv.ts  zip.ts (splits pages with pdf-lib, names <number>.pdf)
│  ├─ ui/
│  │   upload/  summary/  stamp-table/  sheet-view/  page-preview/
│  └─ app.ts             DOQFY header + page layout
├─ public/zxing/        self-hosted zxing_reader.wasm
├─ vercel.json          static output + security headers (CSP)
└─ docs/                this design + the plan
```

**Libraries**
- `pdfjs-dist`: reads the text layer and renders pages.
- `zxing-wasm`: the browser build of zxing-cpp, the same engine as our Python version.
- `pdf-lib`: splits multi-stamp PDFs into one PDF per stamp. A PDF locked against editing is split by pdf.js instead:
  pdf-lib cannot read what is in it.
- `exceljs`: reads a vendor list given as Excel.
- `fflate`: builds the ZIP.
- Unzipping the QR data uses the browser's built-in gzip support; no library needed.

**One pipeline, one pattern table.** There is no per-state code. A page's differences come from its
*issuing system*, and there are only five so far: SHCIL, which covers 20+ states, Kerala Treasury,
Bihar, Jharkhand receipts and Haryana e-GRAS.

Every page goes through the same three steps:

1. **Gather text.**
   - **Text layer first, on every page.**
   - If the text layer is invisible OCR text (text-rendering mode 3, the kind a phone or scanner app
     adds), it is used only as a hint and must be confirmed by a code.
   - If no number is found yet, or the text needs confirming, read the codes on the page, cheapest pass
     first. Stop as soon as a QR (or Code 39) number turns up; a Code 128 alone holds no fields, so
     the search for the QR goes on and the barcode is the fallback:
     1. the page rendered at 300 dpi;
     2. the scan's own pixels as stored in the PDF, enlarged 2x (bicubic, like OpenCV's INTER_CUBIC),
        read as grey and as Otsu black-and-white. pdf.js renders scans differently from the Python
        version's pdfium; reading the stored pixels recovered 14 stamps the rendered page lost;
     3. the page at 600 dpi;
     4. the page at 600 dpi, blurred, converted to black-and-white (Otsu).

     Each pass reads every QR, Code 128 and Code 39 on the page.
2. **Unwrap.** A code that is a SHCIL envelope (`ES01BG…` → base64 → gzip → data block, three
   variants including the 2018 Java map) is unwrapped into plain `CODE:value` text. Everything else is
   already text.
3. **Match the pattern table.** Every piece of gathered text is checked against one ordered table.
   The first system whose number pattern matches wins:

| System | Number pattern | Type | Field parser |
|---|---|---|---|
| SHCIL e-Stamp | `IN-[A-Z]{2}\d{14}[A-Z]` (state = letters 4–5) | Certificate No. | `CODE:value` lines / Java map |
| Kerala Treasury | `e-Stamp Serial Number: (\d{18})` | Certificate No. | `Label: value` lines |
| Bihar | `BR\d{21}` | Certificate No. | split on `\|` |
| Jharkhand receipt | `Receipt Number : ([0-9a-f]{20})` or QR `^([0-9a-f]{20})-Date:` | **Receipt No.** | split on `-` / labels |
| Haryana e-GRAS | `Certificate No. ([A-Z0-9]*[A-Z][A-Z0-9]*)` on a page that also says `GRN`, or a Code 39 containing letters | Certificate No. | labels |

- **Adding a state or system is one new row.** A new SHCIL state needs nothing at all.
- **Two different numbers of the same system on one page** gets status Check: it could be two stamps
  on one page.
- **Text and code disagree:** the code wins and the row is marked Check.
- **GRN** numbers go into the table but are **never** used as a name: one GRN can pay for many stamps.

**Status of a row**

| Status | Meaning | In the ZIP |
|---|---|---|
| Renamed | Number read, appears once in the batch | `renamed/<number>.pdf` |
| Duplicate | Number appears on 2+ pages; none of them renamed | `check/<original>_p<N>.pdf` |
| Check | Number read from a fallback with fields missing (Code 128), a franking number beside an unread QR, or a typed number in an unknown format | `check/<original>_p<N>.pdf` until a person confirms it |
| No stamp found | No readable code on the page | `check/<original>_p<N>.pdf` |
| Error | PDF corrupt or password-protected | listed only |

## 6. What the user sees

```
┌ Doqfy ───────────────────────────────── Stamp Renamer ───────────── [Inward] ┐
│ Dashboard >> Stamp Renamer                                                   │
│ ┌ Upload stamps ───────────────────────────────────────────────────────────┐ │
│ │   ⤒  Drop a folder or PDFs here     [Choose folder]  [Choose files]      │ │
│ │   ████████████░░░░░  JHARKHAND.pdf · page 120 / 200 · 1:05 elapsed        │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│ [ 274 pages ] [ 268 renamed ] [ 2 duplicates ] [ 4 no stamp ] [ 0 errors ]   │
│ ┌ Stamp Details ─── [State ▾] [Status ▾] [Read from ▾] [🔍 Search number] ┐ │
│ │                         [Sheet view]  [Export ▾ CSV · ZIP]               │ │
│ │ Number            Type     State Duty Issued    File        Pg Status  👁 │ │
│ │ IN-PY039054…      Cert.    PY    50   10-Dec-26 24 PAPER…    1 Renamed 👁 │ │
│ │ R0B2026L608       Cert.    HR    300  …         Report-26    1 Duplic. 👁 │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

- The summary tiles copy the dashboard's "Order Details" cards. Status badges use DOQFY's own colours:
  Renamed = completed green, Duplicate = rejected red, Check = progress orange, No stamp = grey.
- The eye icon opens the page image in a side panel, so a flagged row can be checked in one click.
- **Sheet view:** a spreadsheet grid with column letters and row numbers, every field as a column, and
  click-to-select cells for copying into Excel. It's read-only.
- Rows stream into the table while processing runs. Every row stays visible, so nothing is silently
  dropped.

## 7. Errors and limits

- **A file that can't be read** (locked, corrupt, password-protected): an Error row; the rest of the
  batch carries on. The browser reads a copy of each file, so the "file in use" error from the `.exe`
  can't happen here.
- **Memory:** 2 pages are read at once (1 on PCs Chrome reports under 4 GB) and released after reading.
  The ZIP is built only when the user clicks Export; it points to the
  PDFs on disk instead of copying them, and never waits on a timer (slowed to one a second behind another tab). Pages cut out
  of longer PDFs wait in the site's private files on disk, as browsers refuse more than about 500 MB of them in memory and the
  download then fails; they are removed half an hour later, or at the next visit after that.
- **Leaving the page** while processing runs triggers a "Leave site?" warning. If the tab still closes or
  crashes, the batch is in History (saved every 2 s) and can be resumed.
- **History:** every batch (numbers, party names and other fields; never the PDFs) is kept in this browser's
  IndexedDB for 14 days, on this computer only, with the time it took (every resume included). Past batches are view only. A number
  already in another batch is marked "Already in …" (a warning; the page is still renamed), except when it is the
  same folder read again (same folder, file name, size and page). If storage is full, reading pauses until the history
  is saved as CSV and cleared; if the disk itself is full, that one batch can go on without being kept.
- **Stamp type** (Auto, or Telangana e-franking; back to Auto for each new batch, kept for its resume): Telangana only
  moves the darkest-colour step to right after the QR area. Every other step still follows, so a wrong choice costs time, not stamps.
- **Last step, the app's own QR decoder** (`qr-decode.ts`): for a dense SHCIL QR (version 19 or 20) that nothing else
  read. It marks unclear squares for the error correction, and fills in the bytes shared by the stamps already read in
  this batch (needs three; memory only). A result counts only if SHCIL's gzip checksum passes.
- **Why no number** (`why` on the row, also in its Note): nothing could be read, code without a number, web link only,
  portal unreachable, DOQFY sticker only, or no code. Counted above the table, so work goes to the commonest reason.
- **Resume** reads only pages that failed for a passing reason (`engine/errors.ts`) and files not finished, and adds
  them to the same batch; pages already read are never replaced. In the same tab it is one click; after the tab
  was closed the browser needs the folder to be chosen again.
- **Internet cuts:** the PDF reader, its image decoders, the barcode readers and one spare are in memory before the first
  page is read, so only Haryana's e-GRAS lookups need the internet afterwards.
- **Vendor list:** any PDF with text, Excel (.xlsx), CSV or text file is read on the page and compared
  with the scanned numbers. A scanned list (no text layer) and old .xls files are refused with a message. "Missing" lists only
  numbers a rule recognises without a label (SHCIL `IN-…`, Bihar `BR…`); other systems still match.
- **DOQFY's own QR** (a `doqfy.in` link that repeats the number) is ignored; the issuer's code is the source.
- **e-Franking Data Matrix** names a page only when no e-Stamp code is on it (Bihar paper carries both).
- **Speed:** about the same as the Python version, roughly 0.2–1 s per scanned page and near-instant for
  text-layer pages. Measured on the samples during testing.

## 8. Testing

1. **Unit tests (Vitest):** every reader, with synthetic QR strings built in the test (no real data in
   the repo); plus duplicate marking, naming, CSV escaping and Otsu thresholding.
2. **Golden comparison:**
   - The Python renamer writes the expected numbers for `../samples - all states/` (22 states, about
     280 stamp pages) to a file outside the repo.
   - The portal's CSV export for the same folder must match it.
   - Every mismatch is investigated. If Python reads a page the portal misses, the "embedded scan
     image ×2" retry from the Python version gets added.
3. **Browser run with Claude in Chrome on `localhost`:**
   - upload the sample folder;
   - check the table, the sheet view, the preview and all three exports;
   - a 105 MB file;
   - a corrupt file.
4. **Deploy to Vercel** and repeat the smoke test.

## 9. Calls I made

- **ZIP layout:** `renamed/` and `check/` folders, with `stamp-list.csv` at the top.
- **Duplicates:** none of the copies is renamed, the same rule as the `.exe`.
- **Text layer is read first on every page (your call).** A real, visible text layer from a digital
  vendor PDF is trusted. An invisible OCR layer added by a scanner or phone app is only a hint and is
  confirmed by the code.
- **Any number of pages per PDF (your call).** The engine never assumes a page count.
- **Embedded-image retry:** left out until the golden test shows it's needed.
- **Pages that aren't stamps** (agreement pages): listed as "No stamp found" rather than hidden, so an
  unreadable stamp page is never missed.
- **Vercel** is the free hobby plan on your account, deployed from the GitHub repo you create.
