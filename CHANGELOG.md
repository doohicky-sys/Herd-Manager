# v46.10 — the 6 Dec 2026 data-loss fix

**What happened.** An out-of-date device (weeks old) opened the app. At launch it tidied its old recycle bin, which — through a flaw in the v46.2+ sync code — made it look like it had unsynced edits. That queued an upload on a 1.5-second timer. The app was meanwhile waiting on the "Changes on two devices" dialog, still holding the OLD copy in memory, so the timer uploaded the old copy over the family's real data *before anyone could answer*. Every other device then pulled the old data. Reproduced exactly (one `PATCH … rev=eq.N`, matching the Supabase log) and fixed.

**Fixes (each independently tested):**
1. **Start-up gate** — nothing is uploaded until the cloud copy has been read and a decision made. Edits made meanwhile queue and go up afterwards, from the right data.
2. **Start-up housekeeping can't mark a device "dirty"** — the recycle-bin tidy at launch is now local-only, and "does this device have unsynced edits?" is read *before* any housekeeping runs. A stale device now simply loads the cloud copy, no dialog.
3. **Shrink guard** — a save that would take the cloud from N animals to far fewer (3+ and <80%) asks first; Cancel reloads the cloud copy. (An explicit "Keep this device's" / "Keep mine" / Restore doesn't ask twice.)
4. **Safety copies + "Recover earlier data"** (More menu): before a device replaces its herd with another copy, or overwrites the cloud copy, it keeps what was about to be lost (IndexedDB, newest 12 automatic + 10 at decision points). Download as a normal backup file or restore. Choosing "Load cloud version" keeps your unsynced edits; choosing "Keep this device's" keeps the cloud copy it replaced.
5. **`SUPABASE_HISTORY.sql`** — server-side history: the database itself keeps earlier versions of the herd (hourly, plus whenever a write would cut 3+ animals; newest 80), so any bad write is recoverable whatever a device does. Not yet run against your database by me.

**Also fixed:** the Recent activity list could show raw `svg xmlns=…` text when two updates to one animal merged; new entries are written correctly and existing damaged ones display cleanly.

Tests: 150 unit checks (R1–R16 are the incident, each safety layer and the recovery screen; the reproduction fails on v46.9), 21 function, 20 layout, 12 photo — all passing.

**Update every device.** Until a device runs v46.10 it still has the old behaviour.

---

# v46.9 — saves are atomic; herd & breeder details sync

**Atomic saves.** The save used to be check-then-write: read the revision, compare, then write — leaving a small window where two simultaneous saves could both pass the check and one would silently overwrite the other. Now the write itself is one conditional update (`UPDATE herd … WHERE rev = <the revision I saw>`), so the database decides who was first:
- If someone else saved in between, our update matches **zero rows**, nothing is overwritten, and the normal "changes on two devices" choice appears (*Keep mine* / *Load theirs*).
- The very first save into an empty table is a plain INSERT, not an upsert; if the row appeared a moment earlier the database refuses (409) and the same choice appears.
- The quiet daily-snapshot sync is conditional too (it used to be a blind upsert): if the partner saved first it backs off and their save survives. It still doesn't bump the revision, so no spurious prompts.
- Booting offline now restores the last-synced revision, so a later save is compared against the right baseline; a device with *no* baseline at all asks instead of silently winning.
- **Optional `SUPABASE_REV_GUARD.sql`** adds a server-side trigger so even an old cached copy of the app can't overwrite newer data (a normal write must advance `rev` by exactly 1). Not run against your database by me — see the notes in the file. Also reminds you to switch off new sign-ups.

**Herd & breeder details now sync.** They lived only in one device's localStorage, so a second device printed a blank certificate header. They're now part of the cloud blob (`herdDetails`), refreshed on load/pull, kept locally for offline use, included in backup/restore, trimmed to 120 chars per field. If the cloud has none yet but this device does, the first sync uploads yours rather than wiping them.

Tests: 132 unit checks (A1–A9 atomic save incl. both race cases, S1–S3 snapshot sync, H1–H6 herd details), 21 function, 20 layout, 12 photo — all passing; the fake server now implements the same conditional-update/409 behaviour.

---

# v46.8 — photo uploads: locked down + shrunk on the phone

**Security: the upload endpoint was an open door.** Any request without a `Sec-Fetch-Site`/`Origin` header (plain `curl`, a script) was accepted, so anyone who found `/imgbb-upload` could use it as a free image host on your ImgBB quota — and the "re-upload from a URL" path would fetch any address you gave it.
- **Sign-in required.** `functions/imgbb-upload.js` now checks the caller's Supabase token against Supabase itself (cached for 60 s per token). The app sends it automatically.
- **Only real images:** content is checked (JPEG/PNG/GIF/WebP/BMP signatures) — a script renamed `.jpg` is rejected — plus a 10 MB cap.
- **URL path restricted** to ImgBB's own `i.ibb.co` links (the "Optimise photos" feature keeps working); no more fetch-anything proxy.
- **CORS** is no longer a wildcard — only the app's own origin is echoed.
- Failed sign-in / rejected files are no longer retried pointlessly; offline or signed-out uploads say so instead of failing mysteriously.
- Also fixed: the uploaded photo URL is now escaped when drawn into the edit form.

**Photos shrink on the phone before upload.** Long edge ≤ 1600 px, re-encoded as JPEG: a 12 MB / 4000 px photo becomes ~0.2–0.7 MB. Already-small photos are untouched. EXIF rotation is honoured, transparent PNGs get a white background, unsupported formats get a plain message. Applies to the camera picker, backup import and the "clean up embedded photos" tool.

**Tests:** `npm test` now also runs 21 checks against the function (they fail 12 against the old one). `npm run test:photos` drives a real browser (12 checks: resize, no-op on small photos, sign-in header, small request body, end-to-end through the file picker). 114 unit + 20 layout + 21 function + 12 photo checks, all passing.

**Deploying:** redeploy the whole project (the function changed). Optional env vars: `ALLOWED_ORIGINS` (e.g. a custom domain; the default `herd-manager-2qd.pages.dev` is built in), `SUPABASE_URL` / `SUPABASE_ANON_KEY` (default to this project's public values). `IMGBB_KEY` is unchanged. **Update every device**: an older cached version of the app uploads without a login and will be refused with "Please sign in again".

---

# v46.7 — locations: integrations

- **Filter by location.** A Location field in the Filter sheet (shown once you have locations for that species): *Anywhere*, *Not housed*, or each location with its animal count. It shows as a removable chip, counts toward "Filter · N", clears with Reset, and resets itself if you switch species or delete the location. Locations also get a **Show in herd list** button.
- **Dashboard "Housing" tile:** housed / total, how many aren't housed, and the busiest locations. Tap it to open Locations. Hidden if you don't use locations.
- **Data health:** new "Not housed in a location" check (only when you use locations); tapping it opens the herd filtered to exactly those animals.
- **Print quick-reference:** a Location column (level and square, e.g. "Back Shed · Top (col 3, row 2)") when locations are in use; names stay escaped.
- **Polish found while checking screenshots in a real browser:** modal titles no longer run under the close button; crowded "11/11now" chart labels fixed; the Recent activity card matches the other dashboard cards on tablets.
- Tests: 114 unit checks (18 new) in three time zones, and 20 real-browser layout checks (`npm run test:layout`).

---

# v46.6 — layout fixes (phone + tablet), verified in a real browser

**Phone: cards running off the right edge.** Reproduced with the screenshots' symptom: when any animal's card had a long name, a `1fr` grid column grew to fit it (iOS Safari measures a flex row's name + sex chip on one line), so the card grid came out wider than the header and summary above it (up to 660px on a 360px screen).
- Every `1fr` grid in the stylesheet is now `minmax(0,1fr)` (14 declarations) so content can never widen a column.
- The card, its header, the name row and the name can all shrink; long names and descriptions wrap (even a 40-character unbroken one). Tighter card padding/avatar on phones so ordinary names stay on one or two lines; the sex chip drops under the name instead of squeezing it.
- The toolbar, tab panes and app container are clamped to the viewport.

**Tablet dashboard.**
- Charts were drawn with `preserveAspectRatio="none"`, stretching text and the end-dot sideways (2.4–3× on a tablet). They now scale uniformly; the first/last axis labels are anchored so they aren't clipped.
- Two-column composition from 700px: the herd-over-time chart sits beside the Born / Rehomed / Births tiles instead of one full-width slab; the Species/Breeds row fills the width instead of leaving half empty.
- The Nail care tile now has proper card styling (light/dark).

**New: `npm run test:layout`** — drives real headless Chromium at phone (390/360/320) and tablet (820×1180, 1024×768) sizes, including a hostile no-wrap case. It reproduces the bugs on v46.5 (10 failures) and passes on v46.6. Needs `npm install` once (downloads a bundled Chromium).

---

# v46.5 — locations: new screens

No more native `prompt()` / `confirm()` anywhere in Locations.

- **Square sheet.** Tap a square → an in-app sheet showing who's on it ("Off square" keeps the animal in the location; "Unassign" removes it) plus a **live-search picker**. Every candidate shows where it lives now ("Moves from Run", "Not housed"), so moving an animal is always deliberate. You can add several animals without closing the sheet.
- **Richer grid.** Avatar (photo if there is one), name label on grids up to 6 wide, "+N" for shared squares, a "+" on empty squares, proper screen-reader labels ("Alpha, Beta — column 1, row 1").
- **Place by tapping.** Animals that are in a level but not on a square are listed under the grid; tap a name, then tap a square.
- **Profile and edit form.** A Location row on the profile (with *Change*/*Assign*, the square, and the last move) and a Location/Level/Column/Row field in the edit form. Saving an unrelated edit never logs a phantom move.
- **Resize grid** with a live "who would lose their square" warning and a confirmation before shrinking.
- **Levels manager.** Add, rename and delete levels in-app; deleting names who moves where and keeps everyone assigned.
- Tests: 96 checks (28 new for the screens), passing in London, New York and Auckland time zones; the runner now fails loudly instead of exiting silently if a step hangs.

---

# v46.4 — locations: single source of truth (data layer)

Where an animal lives is now stored **only on the animal** (`locationId`, `levelId`, optional `cell: {x,y}`). The grid is derived every time it's drawn, so the ghost/orphan bugs can't happen.

- **Several animals can share a square** (the cell shows the first avatar plus a "+N" badge).
- **`repairLocations()`** — idempotent migration, run at boot, on pull and on import. Converts old `level.cells` grids into `animal.cell`; where they disagree the animal wins (ghost cells dropped), clears pointers to deleted locations, repairs bad levels, drops out-of-bounds squares, and removes `level.cells` for good. Old backups still import and are migrated.
- **One way to move an animal:** `assignAnimalToLocation(id, loc, level, {x,y})` — works between squares, levels and locations; records a move history (`locHistory`, capped at 30) and an activity entry.
- **Dead, rehomed, binned or purged animals never occupy a square;** restoring from the bin puts them straight back.
- **`deleteLevel`** moves its animals to another level (square cleared); **`deleteLocation`** clears every pointer; **`resizeLocation`** + `locationResizeImpact` keep animals in the location but unplace those outside the new grid.
- Animals already in a location can now be moved to another square or level (the old picker hid them).
- Backup import/export keep `cell` and `locHistory`.
- Screens are unchanged apart from the "+N" badge and the count text ("3 animals here"); the redesigned UI is the next step.
- Tests: 68 checks, passing in London, New York and Auckland time zones.

**Update every device** — an older version will write the old format back (harmless; the migration just reconciles it again).

---

# v46.2 — data-integrity pass

Fixes (all covered by `npm test`, which boots the real app in jsdom against a fake Supabase):

- **Locations now sync.** They were never read from or written to the cloud, and were wiped on every online boot.
- **Offline edits are no longer overwritten.** A persisted dirty flag + sync baseline: on launch, unsynced local edits are kept and pushed; if the cloud *also* changed you're asked which to keep.
- **Pull (pull-to-refresh / More → Pull) flushes pending edits first** instead of discarding them.
- **Offline no longer signs you out.** Only a server rejection of the refresh token clears the session; refreshes are single-flight.
- **Import/restore keeps everything**: neutered flag, location/level, health log. Imported pairings, locations, activity and snapshots are now sanitised (ids handler-safe, activity HTML stripped).
- **Removing a litter no longer corrupts the rest**; new litter rows never reuse an id.
- **Dates use local time**, not UTC — due dates were a day early in BST; "today" defaults were wrong just after midnight.
- Removed the `pagehide` keepalive save (bypassed the conflict guard, capped at 64 KB so it saved nothing for a real herd). The dirty flag replaces it.
- Stopped writing a second full copy of the herd to localStorage on import.

Old v26/v27 notes moved to `docs-archive/` (they described a pre-auth state).

## Still open (see review)
Atomic `PATCH ... rev=eq.N` guard · auth on `/imgbb-upload` · client-side photo resize · weights hard-coded to grams · herd/breeder details not synced · history-entry leak on overlays · inline handlers / strict CSP · cloud data itself isn't sanitised on read.
