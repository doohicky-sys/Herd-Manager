// ── Locations ────────────────────────────────────────────────────────────
// A location is a named space you define yourself — "Back Shed", "Paddock
// 2" — tagged with a type purely to help filter/browse, not to restrict
// what you can assign there (a rabbit can live in a "Field" location if
// that's genuinely true for your setup). Any animal, any species, can be
// assigned to any location.
//
// Shape of one location record (a DEFINITION only — it never lists who is in it):
//   { id, species, name, type, cols, rows, levels: [{ id, name }] }
//
// SINGLE SOURCE OF TRUTH (v46.4): where an animal lives is stored ONLY on the
// animal —  p.locationId, p.levelId and optionally p.cell = { x, y }. The grid
// is derived from the animals every time it is drawn (see occupantsAt), so a
// moved, deleted, dead or rehomed animal can never leave a ghost behind, and
// a square can hold several animals (cages are often shared). Before v46.4 the
// grid also stored level.cells[].pigId; repairLocations() migrates that.
//
// LEVELS — why they exist: a flat 2D grid genuinely cannot represent a
// three-tier hutch or rack — "Top", "Middle", and "Bottom" occupy the same
// footprint but are physically different spaces, and pretending otherwise
// would just be wrong, not simplified. Real warehouse-management software
// solves this the same way: one 2D footprint, multiple selectable levels
// viewed one at a time (not rendered simultaneously in one flat view).
//
// Levels are OPT-IN, not a mode switch — every location starts with exactly
// one level (created automatically, never shown as a choice), so a field
// or paddock owner never has to think about levels at all. The level
// picker UI only appears once a SECOND level has been added. This is
// deliberately the same system for every location type, not a separate
// "cage mode" vs "field mode" — a rack is just a location that happens to
// have more than one level.
//
// Assignment is fields on the animal itself — p.locationId and
// p.levelId (+ optional p.cell) — same pattern as p.species. p.levelId is
// only meaningful alongside a p.locationId that has more than one level;
// for a single-level location it's set to that one level's id but never
// surfaced in the UI, since there's nothing to choose between.

const LOCATION_TYPES = {
  "cage":    { label: "Cage",    icon: "package" },
  "hutch":   { label: "Hutch",   icon: "home" },
  "pen":     { label: "Pen",     icon: "package" },
  "stable":  { label: "Stable",  icon: "home" },
  "stall":   { label: "Stall",   icon: "package" },
  "field":   { label: "Field",   icon: "rainbow" },
  "paddock": { label: "Paddock", icon: "rainbow" },
  "run":     { label: "Run",     icon: "package" },
  "coop":    { label: "Coop",    icon: "home" },
  "other":   { label: "Other",   icon: "tag" }
};
function ensureLocationsArray() {
  if (!Array.isArray(locations)) locations = [];
  return locations;
}
function locationsForSpecies(species) {
  return ensureLocationsArray().filter(l => (l.species||DEFAULT_SPECIES) === (species||activeSpecies));
}
function locationById(id) {
  return ensureLocationsArray().find(l => l.id === id);
}
// Every location has at least one level once this has run on it — call it
// wherever a location is read, not just where it's created, so a location
// loaded from an older save (or a malformed import) never ends up with a
// missing/empty levels array and breaks the level-picker logic downstream.
function ensureLocationLevels(loc) {
  if (!Array.isArray(loc.levels) || !loc.levels.length) {
    loc.levels = [{ id: `lvl${Date.now()}`, name: "Main" }];
  }
  return loc.levels;
}
function levelById(loc, levelId) {
  return ensureLocationLevels(loc).find(l => l.id === levelId);
}
// An animal that still counts as "here": not in the bin, not dead, not rehomed.
// Deliberately species-independent (unlike isActiveInCurrentSpecies).
function isLivePig(p) { return !!p && !p.deleted && !p.dead && !p.rehomed; }
function cellInBounds(loc, c) {
  return !!c && Number.isInteger(c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0 && c.x < loc.cols && c.y < loc.rows;
}
function addLevel(locationId, name) {
  const loc = locationById(locationId); if (!loc) return null;
  const levels = ensureLocationLevels(loc);
  const trimmed = (name||"").trim() || `Level ${levels.length + 1}`;
  const lvl = { id: `lvl${Date.now()}${Math.random().toString(36).slice(2,5)}`, name: trimmed };
  levels.push(lvl);
  save();
  return lvl;
}
function renameLevel(locationId, levelId, name) {
  const loc = locationById(locationId); if (!loc) return;
  const lvl = levelById(loc, levelId); if (!lvl) return;
  const trimmed = (name||"").trim();
  if (!trimmed) { toast("Give this level a name.", "err"); return; }
  lvl.name = trimmed;
  save();
}
// Animals on the deleted level move to `moveToLevelId` (default: the first
// remaining level) and lose their square — the square belonged to the old
// level. Applies to EVERY record pointing at it (bin/dead/rehomed too), so no
// levelId is ever left dangling.
function deleteLevel(locationId, levelId, moveToLevelId) {
  const loc = locationById(locationId); if (!loc) return false;
  const levels = ensureLocationLevels(loc);
  if (levels.length <= 1) { toast("A location needs at least one level.", "err"); return false; }
  const target = levels.find(l => l.id === moveToLevelId && l.id !== levelId) || levels.find(l => l.id !== levelId);
  pigs.forEach(p => {
    if (p.locationId === locationId && p.levelId === levelId) { p.levelId = target.id; delete p.cell; }
  });
  loc.levels = levels.filter(l => l.id !== levelId);
  save();
  return true;
}
function animalsInLocation(locId, levelId) {
  return pigs.filter(p => isActiveInCurrentSpecies(p) && p.locationId === locId && (levelId ? p.levelId === levelId : true));
}
// Who is standing on one square — derived, never stored.
function occupantsAt(loc, levelId, x, y) {
  return pigs.filter(p => isLivePig(p) && p.locationId === loc.id && p.levelId === levelId && p.cell && p.cell.x === x && p.cell.y === y);
}
// In this level but not on any square (placed "in the location" generally).
function unplacedIn(loc, levelId) {
  return pigs.filter(p => isLivePig(p) && p.locationId === loc.id && p.levelId === levelId && !p.cell);
}
function animalCountByLocation() {
  const counts = {};
  pigs.filter(isActiveInCurrentSpecies).forEach(p => {
    if (p.locationId) counts[p.locationId] = (counts[p.locationId]||0) + 1;
  });
  return counts;
}
function validateLocationName(name, species, excludeId) {
  const trimmed = (name||"").trim();
  if (!trimmed) return "Give it a name.";
  const dupe = locationsForSpecies(species).find(l => l.id !== excludeId && l.name.toLowerCase() === trimmed.toLowerCase());
  if (dupe) return "You already have a location with this name.";
  return null;
}
function createLocation(name, type, cols, rows) {
  const err = validateLocationName(name, activeSpecies);
  if (err) { toast(err, "err"); return null; }
  const loc = {
    id: `loc${Date.now()}`,
    species: activeSpecies,
    name: name.trim(),
    type: LOCATION_TYPES[type] ? type : "other",
    cols: Math.max(1, Math.min(20, parseInt(cols,10) || 4)),
    rows: Math.max(1, Math.min(20, parseInt(rows,10) || 4)),
    levels: []
  };
  ensureLocationLevels(loc); // seeds the one implicit "Main" level
  ensureLocationsArray().push(loc);
  logActivity(`${icon("home",14,"icon-inline")} "${xe(loc.name)}" added as a new ${xe(LOCATION_TYPES[loc.type].label.toLowerCase())}`);
  save();
  return loc;
}
function renameLocation(id, name, type) {
  const loc = locationById(id); if (!loc) return null;
  const err = validateLocationName(name, loc.species, id);
  if (err) { toast(err, "err"); return null; }
  loc.name = name.trim();
  if (LOCATION_TYPES[type]) loc.type = type;
  save();
  return loc;
}
function deleteLocation(id) {
  const loc = locationById(id); if (!loc) return;
  // Clear every record that points here (bin/dead/rehomed included) so no
  // locationId is ever left pointing at nothing.
  pigs.forEach(p => { if (p.locationId === id) { delete p.locationId; delete p.levelId; delete p.cell; } });
  locations = ensureLocationsArray().filter(l => l.id !== id);
  logActivity(`"${xe(loc.name)}" was deleted`);
  save();
}
// Which animals would lose their square if the grid became cols × rows.
function locationResizeImpact(locId, cols, rows) {
  const loc = locationById(locId); if (!loc) return [];
  return pigs.filter(p => isLivePig(p) && p.locationId === locId && p.cell && (p.cell.x >= cols || p.cell.y >= rows));
}
// Animals outside the new bounds keep their location + level but lose their
// square (they become "placed here, no square"), never silently unassigned.
function resizeLocation(locId, cols, rows) {
  const loc = locationById(locId); if (!loc) return false;
  const c = Math.max(1, Math.min(20, parseInt(cols,10) || loc.cols));
  const r = Math.max(1, Math.min(20, parseInt(rows,10) || loc.rows));
  pigs.forEach(p => { if (p.locationId === locId && p.cell && (p.cell.x >= c || p.cell.y >= r)) delete p.cell; });
  loc.cols = c; loc.rows = r;
  save();
  return true;
}
function locationLabel(locId, levelId) {
  const loc = locationById(locId); if (!loc) return "";
  const lvl = levelById(loc, levelId);
  return ensureLocationLevels(loc).length > 1 && lvl ? `${loc.name} \u00b7 ${lvl.name}` : loc.name;
}
// THE one way to move an animal. Pass no locationId to unassign. levelId
// defaults to the first level; cell ({x,y}) is optional and ignored if it
// falls outside the grid. Cell-only changes (moving between squares in the
// same level) are not logged as a move.
function assignAnimalToLocation(pigId, locationId, levelId, cell) {
  const p = pigs.find(x => x.id === pigId); if (!p) return false;
  const before = p.locationId ? locationLabel(p.locationId, p.levelId) : "";
  const beforeKey = `${p.locationId||""}|${p.levelId||""}`;
  if (!locationId) {
    delete p.locationId; delete p.levelId; delete p.cell;
  } else {
    const loc = locationById(locationId); if (!loc) return false;
    const levels = ensureLocationLevels(loc);
    p.locationId = locationId;
    p.levelId = (levelId && levels.some(l => l.id === levelId)) ? levelId : levels[0].id;
    if (cell && cellInBounds(loc, cell)) p.cell = { x: cell.x, y: cell.y }; else delete p.cell;
  }
  const afterKey = `${p.locationId||""}|${p.levelId||""}`;
  if (afterKey !== beforeKey) {
    const after = p.locationId ? locationLabel(p.locationId, p.levelId) : "";
    if (!Array.isArray(p.locHistory)) p.locHistory = [];
    p.locHistory.push({ d: localISODate(), from: before.slice(0,120), to: after.slice(0,120) });
    if (p.locHistory.length > 30) p.locHistory = p.locHistory.slice(-30);
    logActivity(after
      ? `${icon("home",14,"icon-inline")} ${xe(p.n)} moved to ${xe(after)}`
      : `${icon("home",14,"icon-inline")} ${xe(p.n)} was unassigned from ${xe(before)}`);
  }
  save();
  return true;
}

// ── Migration / repair ───────────────────────────────────────────────────
// Idempotent, in the same spirit as repairFamilyLinks(): safe to run on every
// boot, every pull and every import, and returns true only if it changed
// something (so callers know whether to persist). It:
//   1. turns the pre-v46.4 level.cells[{pigId,x,y}] grids into p.cell on the
//      animal — where the two disagree the ANIMAL wins (that is what the
//      profile and counts always read), so a ghost cell is simply dropped;
//   2. removes level.cells for good;
//   3. clears pointers to locations that no longer exist, repairs a bad
//      levelId, and drops a square that is outside the grid.
function repairLocations() {
  let changed = false;
  const locs = ensureLocationsArray();
  const byId = {};
  locs.forEach(loc => {
    if (!Number.isInteger(loc.cols) || loc.cols < 1 || loc.cols > 20) { loc.cols = Math.max(1, Math.min(20, parseInt(loc.cols,10) || 4)); changed = true; }
    if (!Number.isInteger(loc.rows) || loc.rows < 1 || loc.rows > 20) { loc.rows = Math.max(1, Math.min(20, parseInt(loc.rows,10) || 4)); changed = true; }
    const hadLevels = Array.isArray(loc.levels) && loc.levels.length;
    ensureLocationLevels(loc);
    if (!hadLevels) changed = true;
    byId[loc.id] = loc;
  });
  const pigById = {};
  pigs.forEach(p => { if (p && p.id) pigById[p.id] = p; });

  locs.forEach(loc => loc.levels.forEach(level => {
    if (!Object.prototype.hasOwnProperty.call(level, "cells")) return;
    (Array.isArray(level.cells) ? level.cells : []).forEach(c => {
      const p = c && pigById[c.pigId];
      if (!p) return;                                   // animal no longer exists → drop
      const pos = { x: c.x, y: c.y };
      if (!p.locationId) {                              // animal had no location → adopt the grid's view
        p.locationId = loc.id; p.levelId = level.id;
        if (cellInBounds(loc, pos)) p.cell = pos;
      } else if (p.locationId === loc.id) {
        if (!p.levelId) p.levelId = level.id;
        if (p.levelId === level.id && !p.cell && cellInBounds(loc, pos)) p.cell = pos;
      }                                                 // else: animal lives elsewhere → ghost cell, dropped
    });
    delete level.cells;
    changed = true;
  }));

  pigs.forEach(p => {
    if (!p) return;
    if (!p.locationId) {
      if ("locationId" in p || "levelId" in p || "cell" in p) { delete p.locationId; delete p.levelId; delete p.cell; changed = true; }
      return;
    }
    const loc = byId[p.locationId];
    if (!loc) { delete p.locationId; delete p.levelId; delete p.cell; changed = true; return; }
    if (!loc.levels.some(l => l.id === p.levelId)) { p.levelId = loc.levels[0].id; delete p.cell; changed = true; }
    if (p.cell !== undefined) {
      if (!cellInBounds(loc, p.cell)) { delete p.cell; changed = true; }
      else if (Object.keys(p.cell).length !== 2) { p.cell = { x: p.cell.x, y: p.cell.y }; changed = true; }
    }
  });
  return changed;
}

// ── UI: list view ────────────────────────────────────────────────────────
// State for the type-filter chip row on the list screen — kept as a plain
// module-level variable (not persisted) since it's a transient view
// preference, same treatment as the herd grid's own filters.
let locationsTypeFilter = "";
function renderLocationsList() {
  const el = document.getElementById("locations-content");
  if (!el) return;
  const all = locationsForSpecies(activeSpecies);
  const typesPresent = [...new Set(all.map(l => l.type))];
  const counts = animalCountByLocation();
  const filtered = locationsTypeFilter ? all.filter(l => l.type === locationsTypeFilter) : all;

  const chipsHTML = typesPresent.length > 1 ? `
    <div class="fs-chips" style="margin-bottom:14px">
      <button type="button" class="fs-chip${!locationsTypeFilter?" fs-chip-on":""}" onclick="setLocationsTypeFilter('')">All types</button>
      ${typesPresent.map(t => `<button type="button" class="fs-chip${locationsTypeFilter===t?" fs-chip-on":""}" onclick="setLocationsTypeFilter('${xe(t)}')">${xe(LOCATION_TYPES[t].label)}</button>`).join("")}
    </div>` : "";

  const listHTML = filtered.length ? `
    <div class="wt-list">${filtered.map(loc => {
      const count = counts[loc.id] || 0;
      const multiLevel = ensureLocationLevels(loc).length > 1;
      const noun = speciesNounPlural(activeSpecies);
      return `<button type="button" class="sheet-item" style="border-bottom:1px solid var(--border)" onclick="openLocationDetail('${xe(loc.id)}')">
        <span class="si">${icon(LOCATION_TYPES[loc.type].icon, 20)}</span>
        <div style="flex:1;text-align:left">
          <div>${xe(loc.name)}</div>
          <div class="sheet-sub">${xe(LOCATION_TYPES[loc.type].label)}${multiLevel?` &middot; ${ensureLocationLevels(loc).length} levels`:""} &middot; ${count} ${count===1?speciesNoun(activeSpecies):noun}</div>
        </div>
        <span aria-hidden="true" style="color:var(--text3)">&#8250;</span>
      </button>`;
    }).join("")}</div>
  ` : `<div class="empty"><span class="empty-icon">${icon("home",34)}</span>No locations yet.<div class="empty-sub">Add your first ${xe(speciesNoun(activeSpecies))} space below.</div></div>`;

  el.innerHTML = `
    <p class="intro">Map out cages, stables, fields, or anywhere else your ${xe(speciesNounPlural(activeSpecies))} live, then assign animals so you always know who's where.</p>
    ${chipsHTML}
    ${listHTML}
    <button class="btn btnp" style="margin-top:16px;width:100%;justify-content:center" onclick="openLocationAdd()">${icon("home",18)} Add a location</button>
  `;
}
function setLocationsTypeFilter(type) {
  locationsTypeFilter = type;
  renderLocationsList();
}

// ── UI: add a location ──────────────────────────────────────────────────
function openLocationAdd() {
  const typeOptions = Object.entries(LOCATION_TYPES).map(([key,info]) => `<option value="${key}">${xe(info.label)}</option>`).join("");
  cov("ov-detail");
  document.getElementById("me").innerHTML = `
    <button class="mc" onclick="cov('ov-edit');navGo('locations')" aria-label="Close">&#10005;</button>
    <div class="mt">Add a location</div>
    <div class="f"><label>Name</label><input id="loc-name" placeholder="e.g. Back Shed, Paddock 2&#8230;"></div>
    <div class="f"><label>Type</label><select id="loc-type">${typeOptions}</select></div>
    <p style="font-size:12px;color:var(--text2);margin:-4px 0 4px">Choose how many squares to map it with &mdash; use a bigger grid for more precision, or keep it small and simple.</p>
    <div class="twocol">
      <div class="f"><label>Width (squares)</label><input type="number" id="loc-cols" value="4" min="1" max="20"></div>
      <div class="f"><label>Depth (squares)</label><input type="number" id="loc-rows" value="4" min="1" max="20"></div>
    </div>
    <div class="ma">
      <button class="btn btnsm" onclick="cov('ov-edit');navGo('locations')">Cancel</button>
      <button class="btn btnp btnsm" id="loc-save" onclick="saveLocationAdd()">Add location</button>
    </div>`;
  document.getElementById("ov-edit").classList.add("open");
}
function saveLocationAdd() {
  const name = document.getElementById("loc-name").value;
  const type = document.getElementById("loc-type").value;
  const cols = document.getElementById("loc-cols").value;
  const rows = document.getElementById("loc-rows").value;
  const loc = createLocation(name, type, cols, rows);
  if (!loc) return; // createLocation already toasted the specific error
  const saveBtn = document.getElementById("loc-save");
  if (saveBtn) pulseButtonSuccess(saveBtn);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    cov("ov-edit"); navGo("locations");
    toast("Location added \u2713");
  }));
}

// ── UI: location detail (map + roster) ──────────────────────────────────
// Transient view state (never saved): which location / level is on screen, and
// whether the person is in "placing" mode (picked an animal, now tapping a square).
let openLocationId = null;
let openLevelId = null;
let placingPigId = null;
function openLocationDetail(locId) {
  const loc = locationById(locId); if (!loc) return;
  openLocationId = locId;
  openLevelId = ensureLocationLevels(loc)[0].id;
  placingPigId = null;
  renderLocationDetail();
}
function locAvatar(p) {
  const inner = p.photo
    ? `<img src="${xe(p.photoThumb||p.photo)}" alt="" loading="lazy" decoding="async">`
    : xe(ini(p.n||"?"));
  return `<span class="loc-cell-av" style="${avStyle(p)}">${inner}</span>`;
}
function renderLocationDetail() {
  const el = document.getElementById("locations-content");
  const loc = locationById(openLocationId);
  if (!el || !loc) { renderLocationsList(); return; }
  const levels = ensureLocationLevels(loc);
  const level = levelById(loc, openLevelId) || levels[0];
  openLevelId = level.id;
  const multiLevel = levels.length > 1;
  const placing = placingPigId ? pigs.find(x => x.id === placingPigId) : null;
  if (placingPigId && !placing) placingPigId = null;
  const showNames = loc.cols <= 6;       // labels only fit on small grids

  let gridCells = "";
  for (let y = 0; y < loc.rows; y++) {
    for (let x = 0; x < loc.cols; x++) {
      const here = occupantsAt(loc, level.id, x, y);
      const label = here.length
        ? `${here.map(a => a.n || "Unnamed").join(", ")} \u2014 column ${x+1}, row ${y+1}`
        : `Empty square \u2014 column ${x+1}, row ${y+1}`;
      gridCells += here.length
        ? `<button type="button" class="loc-cell loc-cell-filled" onclick="locCellTap(${x},${y})" aria-label="${xe(label)}" title="${xe(label)}">${locAvatar(here[0])}${showNames ? `<span class="loc-cell-name">${xe((here[0].n||"").slice(0,9))}</span>` : ""}${here.length > 1 ? `<span class="loc-cell-more">+${here.length-1}</span>` : ""}</button>`
        : `<button type="button" class="loc-cell${placing ? " loc-cell-target" : ""}" onclick="locCellTap(${x},${y})" aria-label="${xe(label)}"><span class="loc-cell-plus" aria-hidden="true">+</span></button>`;
    }
  }

  const levelTabsHTML = multiLevel ? `
    <div class="fs-chips" style="margin-bottom:12px">
      ${levels.map(l => `<button type="button" class="fs-chip${l.id===level.id?" fs-chip-on":""}" onclick="switchLocationLevel('${xe(l.id)}')">${xe(l.name)}</button>`).join("")}
      <button type="button" class="fs-chip" onclick="openLevelManager()">Levels&#8230;</button>
    </div>` : "";

  const unplaced = unplacedIn(loc, level.id);
  const unplacedHTML = unplaced.length ? `
    <div class="ig-label" style="margin-top:14px">In ${xe(multiLevel ? level.name : loc.name)}, not on a square</div>
    <div class="fs-chips">${unplaced.map(a => `<button type="button" class="fs-chip${a.id===placingPigId?" fs-chip-on":""}" onclick="startPlacing('${xe(a.id)}')">${xe(a.n||"Unnamed")}</button>`).join("")}</div>
    <p class="loc-hint">Tap a name, then tap a square to place it.</p>` : "";

  const placingBanner = placing ? `
    <div class="loc-place-banner" role="status">
      <span>Tap a square to place <strong>${xe(placing.n||"this animal")}</strong></span>
      <button type="button" class="btn btnsm" onclick="cancelPlacing()">Cancel</button>
    </div>` : "";

  const totalHere = animalsInLocation(loc.id).length;
  const onLevel = animalsInLocation(loc.id, level.id).length;
  el.innerHTML = `
    <button type="button" class="btn btnsm" style="margin-bottom:12px" onclick="navGo('locations')">${icon("x",14)} Back to locations</button>
    <div class="ig-label">${xe(loc.name)} <span style="font-weight:400;color:var(--text2)">&middot; ${xe(LOCATION_TYPES[loc.type].label)}</span></div>
    ${levelTabsHTML}
    ${placingBanner}
    <div class="loc-grid" style="grid-template-columns:repeat(${loc.cols},1fr)">${gridCells}</div>
    <p class="loc-hint">Tap a square to see who&#8217;s there or place an animal. ${totalHere} animal${totalHere===1?"":"s"} here${multiLevel ? ` &middot; ${onLevel} on ${xe(level.name)}` : ""}.</p>
    ${unplacedHTML}
    <div class="ma" style="margin-top:14px;flex-wrap:wrap">
      <button class="btn btnsm" onclick="showLocationInHerd('${xe(loc.id)}')">Show in herd list</button>
      <button class="btn btnsm" onclick="openLocationRename('${xe(loc.id)}')">Rename / type</button>
      <button class="btn btnsm" onclick="openLocationResize('${xe(loc.id)}')">Resize grid</button>
      <button class="btn btnsm" onclick="openLevelManager()">${multiLevel ? "Levels" : "Add levels"}</button>
      <button class="btn btnd btnsm" onclick="confirmDeleteLocation('${xe(loc.id)}')">Delete</button>
    </div>
  `;
}
function switchLocationLevel(levelId) { openLevelId = levelId; renderLocationDetail(); }
function startPlacing(pigId) { placingPigId = pigId; renderLocationDetail(); }
function cancelPlacing() { placingPigId = null; renderLocationDetail(); }
function locCellTap(x, y) {
  if (placingPigId) {
    const p = pigs.find(a => a.id === placingPigId);
    assignAnimalToLocation(placingPigId, openLocationId, openLevelId, { x, y });
    placingPigId = null;
    renderLocationDetail();
    if (p) toast(`${p.n || "Animal"} placed \u2713`);
    return;
  }
  openLocationSquare(x, y);
}

// ── UI: one square (who's here + add someone) ───────────────────────────
// An in-app sheet with live search — no native prompt()/confirm(). Each
// candidate shows where it lives now, so moving an animal between places is
// always a deliberate, visible choice.
let sqState = null;
function openLocationSquare(x, y) {
  sqState = { x, y, q: "" };
  cov("ov-detail");
  renderLocationSquareModal();
  document.getElementById("ov-edit").classList.add("open");
}
function squareContext() {
  const loc = locationById(openLocationId); if (!loc || !sqState) return null;
  const level = levelById(loc, openLevelId); if (!level) return null;
  return { loc, level, x: sqState.x, y: sqState.y };
}
function renderLocationSquareModal() {
  const c = squareContext(); if (!c) return;
  const here = occupantsAt(c.loc, c.level.id, c.x, c.y);
  const multi = ensureLocationLevels(c.loc).length > 1;
  document.getElementById("me").innerHTML = `
    <button class="mc" onclick="closeLocationSquare()" aria-label="Close">&#10005;</button>
    <div class="mt">${xe(c.loc.name)}${multi ? ` &middot; ${xe(c.level.name)}` : ""} &middot; column ${c.x+1}, row ${c.y+1}</div>
    ${here.length ? `
      <div class="ig-label">On this square</div>
      <div class="wt-list">${here.map(p => `
        <div class="wt-row loc-occ">
          <span class="loc-occ-name">${locAvatar(p)} ${xe(p.n||"Unnamed")}</span>
          <span class="loc-occ-actions">
            <button class="btn btnsm" onclick="squareUnplace('${xe(p.id)}')">Off square</button>
            <button class="btn btnsm" onclick="squareUnassign('${xe(p.id)}')">Unassign</button>
          </span>
        </div>`).join("")}</div>` : ""}
    <div class="ig-label" style="margin-top:12px">${here.length ? "Add another" : "Place an animal here"}</div>
    <div class="f"><input id="sq-search" type="search" placeholder="Search by name&#8230;" autocomplete="off" aria-label="Search animals" oninput="squareSearchInput()" value="${xe(sqState.q)}"></div>
    <div id="sq-list" class="loc-pick-list" role="list"></div>
    <div class="ma"><button class="btn btnp btnsm" onclick="closeLocationSquare()">Done</button></div>`;
  renderSquareCandidates();
}
function placementNote(p, loc) {
  if (!p.locationId) return "Not housed";
  if (p.locationId === loc.id) {
    return p.cell ? `Now on column ${p.cell.x+1}, row ${p.cell.y+1} here \u2014 will move` : "Already here, no square";
  }
  const where = locationLabel(p.locationId, p.levelId);
  return where ? `Moves from ${where}` : "Housed elsewhere";
}
function renderSquareCandidates() {
  const c = squareContext(); const list = document.getElementById("sq-list"); if (!c || !list) return;
  const here = occupantsAt(c.loc, c.level.id, c.x, c.y);
  const q = (sqState.q || "").trim().toLowerCase();
  const all = pigs.filter(p => isActiveInCurrentSpecies(p) && !here.some(h => h.id === p.id))
    .filter(p => !q || String(p.n || "").toLowerCase().includes(q))
    .sort((a, b) => String(a.n || "").localeCompare(String(b.n || "")));
  if (!all.length) { list.innerHTML = `<div class="ig-free" style="color:var(--text2)">${q ? "No animals match that search." : "No other animals to place."}</div>`; return; }
  const shown = all.slice(0, 60);
  list.innerHTML = shown.map(p => `
    <button type="button" class="sheet-item" role="listitem" onclick="squarePlace('${xe(p.id)}')">
      <span class="si">${locAvatar(p)}</span>
      <div style="flex:1;text-align:left"><div>${xe(p.n||"Unnamed")}</div><div class="sheet-sub">${xe(placementNote(p, c.loc))}</div></div>
    </button>`).join("") + (all.length > shown.length ? `<div class="ig-free" style="color:var(--text2);font-size:12px">${all.length - shown.length} more &mdash; type to narrow the list</div>` : "");
}
function squareSearchInput() {
  const el = document.getElementById("sq-search"); if (!sqState || !el) return;
  sqState.q = el.value;
  renderSquareCandidates();
}
function squarePlace(pigId) {
  const c = squareContext(); if (!c) return;
  const p = pigs.find(x => x.id === pigId);
  assignAnimalToLocation(pigId, c.loc.id, c.level.id, { x: c.x, y: c.y });
  sqState.q = "";
  renderLocationSquareModal();
  renderLocationDetail();
  if (p) toast(`${p.n || "Animal"} placed \u2713`);
}
function squareUnplace(pigId) {          // keep it in this location + level, just not on a square
  const c = squareContext(); if (!c) return;
  assignAnimalToLocation(pigId, c.loc.id, c.level.id);
  renderLocationSquareModal(); renderLocationDetail();
}
function squareUnassign(pigId) {         // not housed anywhere any more
  assignAnimalToLocation(pigId, null);
  renderLocationSquareModal(); renderLocationDetail();
}
function closeLocationSquare() { sqState = null; cov("ov-edit"); renderLocationDetail(); }

// ── UI: location fields on an animal (profile "Change" + edit form) ─────
function locationDynamicHTML(pfx, loc, levelId, cell) {
  if (!loc) return "";
  const levels = ensureLocationLevels(loc);
  const lv = levels.some(l => l.id === levelId) ? levelId : levels[0].id;
  const nums = (n, sel) => `<option value="">&mdash;</option>` + Array.from({ length: n }, (_, i) =>
    `<option value="${i}"${sel === i ? " selected" : ""}>${i+1}</option>`).join("");
  return `
    ${levels.length > 1 ? `<div class="f"><label for="${pfx}lvl">Level</label><select id="${pfx}lvl">${levels.map(l => `<option value="${xe(l.id)}"${l.id===lv?" selected":""}>${xe(l.name)}</option>`).join("")}</select></div>` : ""}
    <div class="twocol">
      <div class="f"><label for="${pfx}col">Column (optional)</label><select id="${pfx}col">${nums(loc.cols, cell ? cell.x : null)}</select></div>
      <div class="f"><label for="${pfx}row">Row (optional)</label><select id="${pfx}row">${nums(loc.rows, cell ? cell.y : null)}</select></div>
    </div>
    <p class="loc-hint" style="margin-top:-4px">Leave column and row blank to place it in the location without a specific square.</p>`;
}
function locationFieldsHTML(p, pfx) {
  const opts = locationsForSpecies(p.species).slice();
  const cur = p.locationId ? locationById(p.locationId) : null;
  if (cur && !opts.includes(cur)) opts.push(cur);
  return `
    <div class="f"><label for="${pfx}loc">Location</label>
      <select id="${pfx}loc" onchange="locFieldsChanged('${pfx}','${xe(p.id)}')">
        <option value="">Not housed</option>
        ${opts.map(l => `<option value="${xe(l.id)}"${l.id===p.locationId?" selected":""}>${xe(l.name)}</option>`).join("")}
      </select></div>
    <div id="${pfx}dyn">${locationDynamicHTML(pfx, cur, p.levelId, p.cell)}</div>`;
}
function locFieldsChanged(pfx, pigId) {
  const p = pigs.find(x => x.id === pigId);
  const sel = document.getElementById(pfx + "loc"), dyn = document.getElementById(pfx + "dyn");
  if (!sel || !dyn) return;
  const loc = sel.value ? locationById(sel.value) : null;
  const same = !!(p && loc && p.locationId === loc.id);
  dyn.innerHTML = locationDynamicHTML(pfx, loc, same ? p.levelId : null, same ? p.cell : null);
}
function readLocationFields(pfx) {
  const sel = document.getElementById(pfx + "loc"); if (!sel) return null;
  if (!sel.value) return { locationId: null };
  const lvl = document.getElementById(pfx + "lvl"), col = document.getElementById(pfx + "col"), row = document.getElementById(pfx + "row");
  return {
    locationId: sel.value,
    levelId: lvl ? lvl.value : null,
    cell: (col && row && col.value !== "" && row.value !== "") ? { x: parseInt(col.value, 10), y: parseInt(row.value, 10) } : null
  };
}
// Applies only if something actually changed, so saving an unrelated edit
// never logs a phantom move.
function applyLocationFields(pigId, f) {
  const p = pigs.find(x => x.id === pigId); if (!p || !f) return false;
  if (!f.locationId) return p.locationId ? assignAnimalToLocation(pigId, null) : false;
  const loc = locationById(f.locationId); if (!loc) return false;
  const levelId = f.levelId || ensureLocationLevels(loc)[0].id;
  const sameCell = (p.cell && f.cell && p.cell.x === f.cell.x && p.cell.y === f.cell.y) || (!p.cell && !f.cell);
  if (p.locationId === f.locationId && p.levelId === levelId && sameCell) return false;
  return assignAnimalToLocation(pigId, f.locationId, levelId, f.cell);
}
function openLocationChange(pigId) {
  const p = pigs.find(x => x.id === pigId); if (!p) return;
  cov("ov-detail");
  document.getElementById("me").innerHTML = `
    <button class="mc" onclick="cov('ov-edit');openDetail('${xe(pigId)}')" aria-label="Close">&#10005;</button>
    <div class="mt">Where does ${xe(p.n)} live?</div>
    ${locationFieldsHTML(p, "pl")}
    <div class="ma">
      <button class="btn btnsm" onclick="cov('ov-edit');openDetail('${xe(pigId)}')">Cancel</button>
      <button class="btn btnp btnsm" onclick="saveLocationChange('${xe(pigId)}')">Save</button>
    </div>`;
  document.getElementById("ov-edit").classList.add("open");
}
function saveLocationChange(pigId) {
  const changed = applyLocationFields(pigId, readLocationFields("pl"));
  cov("ov-edit"); openDetail(pigId);
  if (changed) toast("Location updated \u2713");
}

// ── UI: resize the grid ─────────────────────────────────────────────────
function openLocationResize(locId) {
  const loc = locationById(locId); if (!loc) return;
  cov("ov-detail");
  document.getElementById("me").innerHTML = `
    <button class="mc" onclick="cov('ov-edit');renderLocationDetail()" aria-label="Close">&#10005;</button>
    <div class="mt">Resize ${xe(loc.name)}</div>
    <div class="twocol">
      <div class="f"><label for="lz-cols">Width (squares)</label><input type="number" id="lz-cols" inputmode="numeric" min="1" max="20" value="${loc.cols}" oninput="locResizeInput('${xe(locId)}')"></div>
      <div class="f"><label for="lz-rows">Depth (squares)</label><input type="number" id="lz-rows" inputmode="numeric" min="1" max="20" value="${loc.rows}" oninput="locResizeInput('${xe(locId)}')"></div>
    </div>
    <p class="loc-hint" id="lz-impact" aria-live="polite"></p>
    <div class="ma">
      <button class="btn btnsm" onclick="cov('ov-edit');renderLocationDetail()">Cancel</button>
      <button class="btn btnp btnsm" onclick="saveLocationResize('${xe(locId)}')">Resize</button>
    </div>`;
  document.getElementById("ov-edit").classList.add("open");
  locResizeInput(locId);
}
function resizeInputs(loc) {
  const c = Math.max(1, Math.min(20, parseInt(document.getElementById("lz-cols").value, 10) || loc.cols));
  const r = Math.max(1, Math.min(20, parseInt(document.getElementById("lz-rows").value, 10) || loc.rows));
  return { c, r };
}
function namesSummary(list) {
  const names = list.map(p => p.n || "Unnamed");
  return names.length <= 3 ? names.join(", ") : `${names.slice(0,3).join(", ")} and ${names.length - 3} more`;
}
function locResizeInput(locId) {
  const loc = locationById(locId); const el = document.getElementById("lz-impact"); if (!loc || !el) return;
  const { c, r } = resizeInputs(loc);
  const impact = locationResizeImpact(locId, c, r);
  el.textContent = impact.length
    ? `${namesSummary(impact)} ${impact.length === 1 ? "is" : "are"} on squares that won\u2019t exist any more. ${impact.length === 1 ? "It" : "They"} would stay in ${loc.name} but lose ${impact.length === 1 ? "its" : "their"} square.`
    : "Everyone keeps their square.";
}
async function saveLocationResize(locId) {
  const loc = locationById(locId); if (!loc) return;
  const { c, r } = resizeInputs(loc);
  const impact = locationResizeImpact(locId, c, r);
  if (impact.length) {
    const ok = await confirmSheet({
      title: "Shrink this grid?",
      body: `${namesSummary(impact)} will stay in ${loc.name} but lose ${impact.length === 1 ? "their" : "their"} square. You can place ${impact.length === 1 ? "them" : "them"} again afterwards.`,
      confirmLabel: "Shrink", danger: true
    });
    if (!ok) return;
  }
  resizeLocation(locId, c, r);
  cov("ov-edit"); renderLocationDetail(); toast("Grid resized \u2713");
}

// ── UI: manage levels ───────────────────────────────────────────────────
function openLevelManager() {
  if (!locationById(openLocationId)) return;
  cov("ov-detail");
  renderLevelManager();
  document.getElementById("ov-edit").classList.add("open");
}
function renderLevelManager() {
  const loc = locationById(openLocationId); if (!loc) return;
  const levels = ensureLocationLevels(loc);
  document.getElementById("me").innerHTML = `
    <button class="mc" onclick="closeLevelManager()" aria-label="Close">&#10005;</button>
    <div class="mt">Levels &mdash; ${xe(loc.name)}</div>
    <p class="loc-hint" style="margin-top:0">Levels are separate floors that share one footprint &mdash; like Top, Middle and Bottom of a hutch.</p>
    ${levels.map(l => {
      const n = animalsInLocation(loc.id, l.id).length;
      return `<div class="loc-level-row">
        <input id="lvn-${xe(l.id)}" value="${xe(l.name)}" aria-label="Level name" onchange="lvlRename('${xe(l.id)}')">
        <span class="sheet-sub">${n} animal${n===1?"":"s"}</span>
        <button class="btn btnd btnsm" ${levels.length < 2 ? "disabled" : ""} onclick="lvlDelete('${xe(l.id)}')">Delete</button>
      </div>`;
    }).join("")}
    <div class="loc-level-row" style="margin-top:10px">
      <input id="lvn-new" placeholder="New level, e.g. Top" aria-label="New level name">
      <button class="btn btnp btnsm" onclick="lvlAdd()">Add</button>
    </div>
    <div class="ma"><button class="btn btnsm" onclick="closeLevelManager()">Done</button></div>`;
}
function lvlRename(levelId) {
  const el = document.getElementById(`lvn-${levelId}`); if (!el) return;
  renameLevel(openLocationId, levelId, el.value);
  renderLevelManager();
}
function lvlAdd() {
  const el = document.getElementById("lvn-new");
  const lvl = addLevel(openLocationId, el ? el.value : "");
  if (lvl) openLevelId = lvl.id;
  renderLevelManager();
}
async function lvlDelete(levelId) {
  const loc = locationById(openLocationId); if (!loc) return;
  const levels = ensureLocationLevels(loc);
  const lvl = levels.find(l => l.id === levelId); if (!lvl || levels.length < 2) return;
  const target = levels.find(l => l.id !== levelId);
  const affected = pigs.filter(p => isLivePig(p) && p.locationId === loc.id && p.levelId === levelId);
  const ok = await confirmSheet({
    title: `Delete the "${lvl.name}" level?`,
    body: affected.length
      ? `${namesSummary(affected)} will move to "${target.name}" and lose their square.`
      : "Nobody is on this level.",
    confirmLabel: "Delete level", danger: true
  });
  if (!ok) return;
  deleteLevel(loc.id, levelId, target.id);
  if (openLevelId === levelId) openLevelId = target.id;
  renderLevelManager();
}
function closeLevelManager() { cov("ov-edit"); renderLocationDetail(); }

function openLocationRename(locId) {
  const loc = locationById(locId); if (!loc) return;
  const typeOptions = Object.entries(LOCATION_TYPES).map(([key,info]) => `<option value="${key}"${key===loc.type?" selected":""}>${xe(info.label)}</option>`).join("");
  cov("ov-detail");
  document.getElementById("me").innerHTML = `
    <button class="mc" onclick="cov('ov-edit');renderLocationDetail()" aria-label="Close">&#10005;</button>
    <div class="mt">Edit location</div>
    <div class="f"><label>Name</label><input id="loc-rename" value="${xe(loc.name)}"></div>
    <div class="f"><label>Type</label><select id="loc-retype">${typeOptions}</select></div>
    <div class="ma">
      <button class="btn btnsm" onclick="cov('ov-edit');renderLocationDetail()">Cancel</button>
      <button class="btn btnp btnsm" onclick="saveLocationRename('${xe(locId)}')">Save</button>
    </div>`;
  document.getElementById("ov-edit").classList.add("open");
}
function saveLocationRename(locId) {
  const name = document.getElementById("loc-rename").value;
  const type = document.getElementById("loc-retype").value;
  const loc = renameLocation(locId, name, type);
  if (!loc) return;
  cov("ov-edit");
  renderLocationDetail();
  toast("Saved \u2713");
}
async function confirmDeleteLocation(locId) {
  const loc = locationById(locId); if (!loc) return;
  const ok = await confirmSheet({
    title: "Delete this location?",
    body: `Any animals placed here will be unassigned, but their own records are untouched. This can't be undone.`,
    confirmLabel: "Delete", danger: true
  });
  if (!ok) return;
  deleteLocation(locId);
  navGo("locations");
  toast("Location deleted");
}


// ── Integrations: herd filter, dashboard tile ───────────────────────────
// The herd filter keeps its hidden <select id="floc"> like every other filter
// (the chip UI and renderGrid read it). Its options are rebuilt from the
// locations of the species on screen, so a stale value from another species
// (or a deleted location) quietly resets instead of hiding every animal.
function syncLocationFilterOptions() {
  const sel = document.getElementById("floc"); if (!sel) return;
  const locs = locationsForSpecies(activeSpecies);
  const counts = animalCountByLocation();
  const housedAny = pigs.some(p => isActiveInCurrentSpecies(p) && p.locationId);
  const want = "" + JSON.stringify([locs.map(l => [l.id, l.name, counts[l.id] || 0]), housedAny]);
  if (sel.dataset.sig !== want) {
    const keep = sel.value;
    sel.innerHTML = `<option value="">Anywhere</option><option value="__none">Not housed</option>` +
      locs.map(l => `<option value="${xe(l.id)}">${xe(l.name)} (${counts[l.id] || 0})</option>`).join("");
    sel.dataset.sig = want;
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : "";
  }
  const field = document.getElementById("floc-field");
  if (field) field.style.display = (locs.length || sel.value) ? "" : "none";
}
// "Show in herd list" button on a location: jump to the herd filtered to it.
function showLocationInHerd(locId) {
  syncLocationFilterOptions();
  const sel = document.getElementById("floc"); if (!sel) return;
  sel.value = locId;
  navGo("herd");
  applyFilters();
}
function locationsSummaryHTML(active) {
  if (!active || !active.length) return "";
  const locs = locationsForSpecies(activeSpecies);
  if (!locs.length) return "";
  const counts = animalCountByLocation();
  const housed = active.filter(p => p.locationId && locationById(p.locationId)).length;
  const unhoused = active.length - housed;
  const top = locs.map(l => ({ l, n: counts[l.id] || 0 })).sort((a, b) => b.n - a.n).slice(0, 4);
  return `
    <button type="button" class="viz-card viz-tile-housing viz-tile-btn" onclick="navGo('locations')" aria-label="Housing summary. Open locations">
      <div class="viz-cap">Housing</div>
      <div class="viz-hero-row">
        <div class="viz-num">${housed}<span class="viz-num-of"> / ${active.length}</span></div>
        <div class="viz-note">housed${unhoused ? ` &middot; ${unhoused} not housed` : ""}</div>
      </div>
      ${top.map(t => `<div class="viz-row"><span>${xe(t.l.name)}</span><strong>${t.n}</strong></div>`).join("")}
      ${locs.length > top.length ? `<div class="viz-note">+ ${locs.length - top.length} more</div>` : ""}
    </button>`;
}
