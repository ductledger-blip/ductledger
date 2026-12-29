# DuctLedger

A local-first HVAC takeoff and variation-pricing workspace for a single estimator. Choose **Try a sample project** to open a fresh Crescent Business Centre tender in Lahore. **Open workspace** returns to your local projects or guides you through a new takeoff. Revision A is approved and frozen. Revision B is editable.

## Accounts and saved projects

DuctLedger signs in through Supabase project `qljwlvaxacseppsrdyqf`. The production site is `https://www.ductledger.site` and the email callback is `https://www.ductledger.site/workspace/`. Sign-in and session verification require internet access. The account stores regional preferences. Local copies stay in IndexedDB, separated by account ID. All projects for the signed-in account sync to private Supabase Storage.

The login and signup forms show **Continue with Google** when the Supabase Google provider is enabled. The Google web client sends users to `https://qljwlvaxacseppsrdyqf.supabase.co/auth/v1/callback`. Keep the client secret in Supabase. The browser exchanges a one-time code using PKCE at `/workspace/`. Open password reset links in the browser that requested them.

Set the Supabase Site URL to `https://www.ductledger.site` and allow only `https://www.ductledger.site/workspace/` as the return URL. The Google web client uses the same site as its JavaScript origin. Keep Google's server callback on Supabase. The browser must start and finish the code exchange on the same origin.

Choose **United Arab Emirates (UAE)** in **Settings** for new projects or **Project settings** for the current project. The UAE preset uses AED, metric units and variation terminology. Amounts are shown with two decimal places.

Changing a priced project's currency requests current GBP, USD, EUR, PKR and AED rates from Coinbase. DuctLedger uses the same quote for every revision, including material and labour rates and saved presets. The project stores original prices, the quote and the retrieval time. Prices you edit use the selected currency. Reopening a project or syncing it to another device keeps the saved quote. Changing currency again requests a new one. If that request fails, the previous settings and prices remain in place. Empty projects can switch currencies offline.

Old production bookmarks redirect to the same page on the custom domain before login. Browser storage is separate for each domain. To recover unsynced files on the original device, open `https://ductledger-qii6.vercel.app/workspace/?localRecovery=1` with the old session, then export a backup or let sync finish. Use the custom domain for new sign-ins.

If a session from the previous deployment is still active in this browser, open **Previous workspace** to export backups. Create a new account and restore the backups there. The new service does not import previous passwords or project data.

Email signup currently opens the workspace without verifying ownership of the address. Use **Settings** to change a password while signed in. Public recovery emails require custom SMTP in Supabase. Update the recovery form’s delivery notice after configuring and testing SMTP.

The `rapid-function` Edge Function checks the signed-in identity and confirmation email before removing the account. It leaves browser data and any Paddle subscription in place. The browser uses only a publishable key.

Checkout sends the account ID to Paddle as `supabase_user_id`. The app does not grant entitlements based on this client-supplied value or a browser checkout event. Automatic subscription updates and project limits require server-side payment verification.

## Run locally

To develop from source, use Node.js 24 LTS and npm. In this directory, run

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Keep the same browser profile and origin to reopen saved work. For a production build with offline caching, run

```sh
npm run build
npx vite preview --host 127.0.0.1
```

Open the production build once while connected so the service worker can cache its assets. Fonts, PDF.js, its worker, PDF font data, image decoders and the sample files are bundled. A new installation needs network access for `npm ci`.

## Use the sample tender

Select **SA-001** on **M-101**. Revision B shows an 800 × 400 mm rectangular duct, a 10 m measured route, 24 m² of net area and an amount of PKR 64,800. Select **Reports** to inspect the PKR 14,800 variation. Select the item ID to return to its highlighted drawing geometry. **Projects → Open sample tender** creates a fresh editable sample.

## Estimate your own tender

1. Choose **Projects → Create project**, then **Add sheets** to import your PDF. Each PDF page becomes a sheet with a stable ID.
2. Choose **Calibrate sheet** below the canvas. Click the two ends of a known dimension, then enter its length in metres or millimetres. **Verify dimension** checks a second dimension with a 1% tolerance. **Edit sheet details** sets the drawing number and title.
3. Use **Measure** to trace a straight run between fitting boundaries, place a counted fitting or locate a riser. Enter riser height explicitly. Use the inspector pencil to edit properties or redraw geometry. Pan, rotate and zoom affect the view only.
4. In **BOQ → Import rates**, choose a CSV or the first worksheet of an XLSX file. Map columns, review prices and correct flagged rows. Each code has one commercial unit and a material or labour basis. Map items to rate codes in the inspector. Expand a grouped BOQ row to see its source items.
5. Resolve exceptions, then **Approve & freeze** Revision A in **Revisions**. This locks its drawings, geometry, calibration, rates, waste assumptions and quantities.
6. From the latest frozen revision, choose **Create revision**. Attach a revised PDF and explicitly pair corresponding pages. Recalibrate the revised sheets, review carried measurements, edit sizes and routes, add new items and remove deleted scope.
7. Revisions opens with changes for the selected sheet. Choose **All sheets** for the project list. Select **Review evidence** to open the correct pair and highlight the drawing item. Confirmation becomes available after its side-by-side evidence has rendered. Scope or price edits return affected reviews to pending. Compare paired sheets side by side or in overlay. **Align points** uses two corresponding points on each drawing. This transformation applies only to the overlay.
8. Reports shows the pricing status, overall variation, and confirmed and pending priced subtotals in PKR. If a changed item cannot be valued, the overall variation is Incomplete. Select the item in the warning to open its drawing. The draft workbook leaves the overall amount blank and lists the affected item, sheet and reason under Outstanding queries. Confirm changed items, then export a workbook or printable client report. Draft reports include outstanding checks. Final issue requires resolved quantities, rates, queries and change confirmations. **Query** pins a tender question to its drawing location.

For a mixed-scale drawing, mark the sheet as containing multiple scales in calibration settings. Measurement is then blocked for that sheet. Export its individual drawing regions as separate PDF sheets and calibrate them independently.

## Quantities and pricing

- Rectangular net sheet area equals twice the sum of width and height in metres, multiplied by length in metres. Circular net sheet area equals π × diameter in metres × length in metres.
- Linear rates use measured length. Square-metre rates use net sheet area. Fittings use explicit per-piece prices.
- Material waste increases the material quantity once. Labour quantities and piece counts are unaffected.
- Priced quantities retain six decimal places. Monetary amounts and scope effects round per line to two decimals. Rate effect is the line variation less its rounded scope effect so cent-level residuals reconcile.
- For comparable lines, scope effect uses the old rate on the quantity difference. Rate effect uses the new quantity on the rate difference. New scope receives its full new amount. Removed scope receives a credit for its old amount. A commercial-unit change produces linked removal and addition lines.
- Priced subtotals include resolved amounts. Unresolved lines display a dash and appear in the exception register. An explicitly entered zero is a valid rate.

**BOQ calculation details** shows the full priced quantities, the individual rate for each item, and the rounded item amounts that make up the subtotal. The compact group quantity is rounded for display. An optional **BOQ roll-up** groups compatible items priced with different contractor codes under a single client code. Such a group displays **Mixed rates** when its item rates differ.

The editor distinguishes m, m² and pc. Choose the commercial pricing unit deliberately when changing between linear and area rates. Equivalent spellings such as m2 and pcs are accepted during import. Existing incompatible mappings remain visible as **Needs remapping**. Resolve them in the inspector to issue a final priced report.

## Reports and backups

**Export report** creates an Excel workbook with Estimate, BOQ, Variation summary, Detailed changes and Outstanding queries worksheets. Estimate and change item IDs link to the corresponding local project. The printable report includes marked drawing excerpts. Choose **Save as PDF** in the browser print dialog.

**Populate client BOQ** reads a simple XLSX workbook, maps code and quantity columns and previews each destination cell. Confirming downloads a separate copy. Formula targets, duplicate or absent matches, merged targets and unsupported advanced workbook features block that write. The generated-workbook export remains available.

Projects and PDF bytes are stored in IndexedDB. **Projects → Back up project** downloads a self-contained `.ductledger` file. **Restore backup** validates it before saving. If the project already exists, restoration makes a separate copy.

Automatic sync is on by default for the current Supabase account. Each edit saves locally with a pending upload in the same IndexedDB transaction. The workspace batches rapid edits for about two seconds, with a maximum wait of twelve seconds before starting a batch. Offline and interrupted changes retry on reconnect or when the workspace next opens. Check for **Synced to cloud** before clearing browser data. When a browser connects, the app also queues any projects for this account that have never synced. It checks project IDs without reading all drawing files into memory. This includes sample projects, restored backups and preserved copies. A deliberately removed cloud backup stays deleted until you edit the local project again.

**Projects → Cloud backups** lets you pause or resume sync for this account in this browser. After sign-in the workspace opens the latest synced edit by Supabase creation time. Uploads of older browser files and empty starter projects have lower priority, so they do not displace recent edits. An explicit project link, the sample demo or pending local work takes priority. The Projects list includes synced projects on other devices. Only the selected project needs a download unless an older backup lacks a project ID in its filename.

The workspace checks for updates on focus, on reconnect and every 20 seconds while visible. It validates incoming projects and PDFs, then checks the local version again before writing. A pending edit or open dialog defers the update. The app uploads the full project before retiring the automatic version it was based on. If two devices edit the same version independently, the latest upload opens first and other versions stay in **Cloud backups**. Edits do not merge. **Save to cloud** creates a manual snapshot and **Restore** still opens a separate copy. Delete cloud backups separately before removing your account.

The private `ductledger-drawings` bucket accepts gzip backups up to 50 MB. The app also limits unpacked files to 256 MB. Storage policies check the authenticated user ID against both the folder and the file owner. Updates are disabled. The policy definitions are in `supabase/migrations`.

The opt-in command `node --import tsx scripts/check-storage.ts` tests old and new projects, interrupted uploads and cross-device sync with the sample PDFs. It creates two temporary accounts on the connected project, checks account isolation and removes the test data.

## Included files

- [Revision A drawing](public/samples/ductledger-rev-a.pdf) and [Revision B drawing](public/samples/ductledger-rev-b.pdf), each with two original sheets
- [Contractor rate workbook](public/samples/contractor-rates.xlsx) and [CSV rate sheet](public/samples/contractor-rates.csv)
- [Client BOQ template](public/samples/client-boq.xlsx) with formatted reference cells and formulas
- [Verification report](VERIFICATION.md)

## Source and tests

React and TypeScript provide the workspace. PDF.js renders original pages beneath the SVG measurement layer. Geometry is stored in unrotated scale-1 page coordinates with a top-left origin. ExcelJS reads and writes the supported workbooks.

`src/model.ts` contains the shared quantity, pricing, comparison, sheet-pairing and aggregation functions. `src/projectStore.ts` handles IndexedDB. `src/io.ts` handles PDFs and backup validation. `src/books.ts` implements workbook import and export. The sample geometry and rates are in `src/sampleLayout.ts`.

Run `npm test` for the acceptance, PDF rendering, account and workspace tests. The checkout test uses a mock. The separate `node scripts/check-supabase.mjs` integration check creates and deletes a temporary account on the linked Supabase project. It runs only when email confirmation is disabled. Run `npm run samples` to regenerate the sample rate sheets and client workbook.

