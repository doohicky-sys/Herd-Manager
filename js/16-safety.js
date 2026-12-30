// ── Safety copies: "recover earlier data" ────────────────────────────────
// Added after a real data-loss incident: an out-of-date device uploaded its old
// copy and every other device then pulled it, so no device still held the
// good data. Now, BEFORE this device replaces what it holds with the cloud copy
// (or overwrites the cloud copy with its own), a full copy of whatever is about
// to be lost is kept in IndexedDB (separate from localStorage, so it doesn't
// compete for that 5 MB quota). More → "Recover earlier data" lists them; each
// can be downloaded as a normal backup file or restored.
//
//   kind "auto"  – taken when a load/pull would replace this device's data with a
//                  meaningfully different copy (keeps the newest 12)
//   kind "guard" – taken at a moment of real risk: you chose between two
//                  versions, or a save was about to overwrite the cloud (keeps 10)
//
// Everything here is best-effort: if IndexedDB isn't available the app carries on.
const SAFETY_DB = "herd-safety-v1", SAFETY_STORE = "copies";
const SAFETY_KEEP = { auto: 12, guard: 10 };

function safetyOpen() {
  return new Promise((res, rej) => {
    if (typeof indexedDB === "undefined" || !indexedDB) return rej(new Error("IndexedDB unavailable"));
    const r = indexedDB.open(SAFETY_DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(SAFETY_STORE, { keyPath: "id", autoIncrement: true }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error("IndexedDB open failed"));
  });
}
function safetyReq(req) { return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); }); }
async function safetyAll() {
  const db = await safetyOpen();
  try { return await safetyReq(db.transaction(SAFETY_STORE, "readonly").objectStore(SAFETY_STORE).getAll()); }
  finally { db.close(); }
}
function safetyDataNow() {
  return { pigs, pairings, activity, snapshots, locations, herdDetails: (typeof getHerdDetails === "function" ? getHerdDetails() : {}) };
}
function safetyFromCloud(c) {
  return { pigs: c.pigs || [], pairings: c.pairings || [], activity: c.activity || [], snapshots: c.snapshots || [],
           locations: Array.isArray(c.locations) ? c.locations : [], herdDetails: c.herdDetails || {} };
}
// What counts as "meaningfully different": the animals and pairings themselves
// (daily snapshots and activity entries churn constantly and don't matter here).
function safetyCoreSig(d) { return payloadSig(JSON.stringify([d.pigs || [], d.pairings || [], d.locations || []])); }

async function captureSafetyCopy(reason, data, kind) {
  try {
    data = data || safetyDataNow();
    if (!Array.isArray(data.pigs) || !data.pigs.length) return false;     // nothing worth keeping
    const k = kind === "guard" ? "guard" : "auto";
    const sig = safetyCoreSig(data);
    const all = await safetyAll();
    if (all.length && all[all.length - 1].sig === sig) return false;       // identical to the newest copy
    const db = await safetyOpen();
    try {
      const store = db.transaction(SAFETY_STORE, "readwrite").objectStore(SAFETY_STORE);
      await safetyReq(store.add({
        at: new Date().toISOString(), reason: String(reason || "").slice(0, 160), kind: k, sig,
        count: data.pigs.filter(p => p && !p.deleted).length, total: data.pigs.length, data
      }));
      const mine = all.filter(r => r.kind === k);                          // trim the oldest of this kind
      const extra = mine.length + 1 - SAFETY_KEEP[k];
      if (extra > 0) {
        const tx2 = db.transaction(SAFETY_STORE, "readwrite").objectStore(SAFETY_STORE);
        for (const r of mine.slice(0, extra)) await safetyReq(tx2.delete(r.id));
      }
    } finally { db.close(); }
    addLog(`Safety copy kept: ${reason}`);
    return true;
  } catch (e) { addLog(`Safety copy skipped: ${e.message}`); return false; }
}
// Call just before replacing this device's data with `incomingCloud`.
async function safetyBeforeReplace(reason, incomingCloud) {
  try {
    const now = safetyDataNow();
    if (!now.pigs.length) return false;
    if (incomingCloud && safetyCoreSig(now) === safetyCoreSig(safetyFromCloud(incomingCloud))) return false;
    return await captureSafetyCopy(reason, now, "auto");
  } catch (_) { return false; }
}

// ── UI ──────────────────────────────────────────────────────────────────
async function openSafetyCopies() {
  const el = document.getElementById("me"); if (!el) return;
  closeSheet && closeSheet();
  el.innerHTML = `<button class="mc" onclick="cov('ov-edit')" aria-label="Close">&#10005;</button><div class="mt">Recover earlier data</div><p class="loc-hint">Loading&#8230;</p>`;
  document.getElementById("ov-edit").classList.add("open");
  let copies = [];
  try { copies = (await safetyAll()).sort((a, b) => b.at.localeCompare(a.at)); } catch (_) {}
  el.innerHTML = `
    <button class="mc" onclick="cov('ov-edit')" aria-label="Close">&#10005;</button>
    <div class="mt">Recover earlier data</div>
    <p class="loc-hint" style="margin-top:0">Before this device replaces its herd with another copy &mdash; or overwrites the cloud copy &mdash; it keeps what was about to be lost. Download one as a backup file, or restore it here. These live on <strong>this device only</strong>.</p>
    ${copies.length ? copies.map(c => `
      <div class="wt-row loc-occ" style="align-items:center">
        <span style="min-width:0"><strong>${xe(new Date(c.at).toLocaleString())}</strong><br>
          <span class="sheet-sub">${xe(c.reason)} &middot; ${c.count} animal${c.count === 1 ? "" : "s"}${c.total !== c.count ? ` (${c.total} records)` : ""}</span></span>
        <span class="loc-occ-actions">
          <button class="btn btnsm" onclick="downloadSafetyCopy(${c.id})">Download</button>
          <button class="btn btnsm btnd" onclick="restoreSafetyCopy(${c.id})">Restore</button>
        </span>
      </div>`).join("") : `<div class="ig-free" style="color:var(--text2)">Nothing saved yet. Copies appear automatically the next time this device is about to replace its data.</div>`}
    <div class="ma"><button class="btn btnsm" onclick="cov('ov-edit')">Done</button></div>`;
}
async function safetyGet(id) { return (await safetyAll()).find(r => r.id === id); }
async function downloadSafetyCopy(id) {
  const c = await safetyGet(id); if (!c) { toast("That copy is no longer available.", "err"); return; }
  const payload = { ...c.data, exportedAt: c.at, recoveredCopy: true, reason: c.reason };
  const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `herd-recovered-${c.at.slice(0, 16).replace(/[:T]/g, "-")}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function restoreSafetyCopy(id) {
  const c = await safetyGet(id); if (!c) { toast("That copy is no longer available.", "err"); return; }
  const ok = await confirmSheet({
    title: "Restore this copy?",
    body: `This replaces everything on this device with the copy from ${new Date(c.at).toLocaleString()} (${c.count} animals) and then syncs it to the cloud, so your partner's devices will receive it too. What's here right now is kept as another safety copy first.`,
    confirmLabel: "Restore", danger: true
  });
  if (!ok) return;
  await captureSafetyCopy("Before restoring an earlier copy", safetyDataNow(), "guard");
  const d = c.data;
  pigs = (d.pigs || []).filter(p => p && typeof p === "object");
  pairings = d.pairings || []; activity = d.activity || []; snapshots = d.snapshots || [];
  locations = Array.isArray(d.locations) ? d.locations : [];
  if (d.herdDetails && Object.keys(d.herdDetails).length) { try { localStorage.setItem("gp_herd_details", JSON.stringify(d.herdDetails)); } catch (_) {} }
  if (typeof repairFamilyLinks === "function") repairFamilyLinks();
  if (typeof repairLocations === "function") repairLocations();
  shrinkGuardWaived = true;          // they just explicitly chose to restore this copy
  saveLocal(); renderAll(); save();
  cov("ov-edit"); toast("Restored \u2713 \u2014 syncing to the cloud");
}
