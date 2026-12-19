# Stamp Renamer e-GRAS reader

A small Chrome / Edge extension. Haryana stamps carry a QR code that only links to the e-GRAS portal
(egrashry.nic.in), and e-GRAS does not answer cloud servers, so the live portal cannot fetch the stamp's
soft copy itself. With this extension installed, the soft copy is fetched from this computer's own
connection, exactly as if someone clicked the link, and the portal reads the certificate number, GRN,
date and duty from it.

## What it can do
- Read **only** `https://egrashry.nic.in` (its single site permission), and only e-GRAS stamp-report links.
- Talk **only** to the Stamp Renamer pages: `https://stamp-renamer.vercel.app` and `http://localhost:4300`.
- Nothing else: no other sites, tabs, history or files. It stores and logs nothing. The stamp scan never leaves the page.

Without the extension the portal works as before; Haryana pages show "e-GRAS portal could not be read".

## Install (pilot, one computer)
1. Chrome: open `chrome://extensions`. Edge: open `edge://extensions`.
2. Turn on **Developer mode** (top right in Chrome, left panel in Edge).
3. Click **Load unpacked** and choose this `extension` folder.
4. Open or reload the Stamp Renamer page. Haryana stamps now show "Read from the e-GRAS portal soft copy".

A company laptop may block Developer mode. For a team, publish it unlisted on the Chrome Web Store, or ask
IT to install it for everyone (Chrome policy `ExtensionInstallForcelist`).

## Check
`node scripts/extension.check.mjs "<an e-GRAS QR link>"` tests the link rules and does one real fetch.
