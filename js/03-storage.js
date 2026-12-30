// ── Local storage ─────────────────────────────────────────────────────────────
// Returns true if the write genuinely succeeded (including the trimmed-retry
// recovery path), false if local storage failed for any reason.
//
// IMPORTANT, HARD-WON CORRECTION: an earlier version of this reported numbers
// from navigator.storage.estimate() when a save failed. That was a genuine
// mistake, not just imprecise wording — estimate() measures IndexedDB, the
// Cache API, and similar systems; it does NOT include localStorage at all
// (confirmed directly: Chrome and Firefox both treat localStorage as
// "non-quota-managed" and estimate() reports nothing for it). So a person
// could see "0.7MB of 10,240MB used" and be told, truthfully but
// misleadingly, that a completely different storage system had plenty of
// room — while localStorage itself, which has its own small, fixed ~5-10MB
// ceiling on every browser regardless of device storage, was the one that
// actually failed. That confusion was a bug in this code's own reasoning,
// not a browser quirk. This version measures the ACTUAL localStorage
// payload size directly (the exact string this save attempted to write),
// which is the only number that's honestly about the system that failed.
let lastStorageWarningAt = 0;
function reportStorageFailure(errName, payloadBytes) {
  // save() can be called from ~30 different places across the app, so once
  // the underlying limit is hit, every tap or edit would trigger this again
  // — a real, separately-reported annoyance on its own. The condition is a
  // standing one, not a fresh event each time, so the full toast now
  // appears at most once every 5 minutes; the sync pill still shows the
  // warning the whole time, so the problem itself is never hidden.
  const now = Date.now();
  const showFullToast = (now - lastStorageWarningAt) > 5 * 60 * 1000;
  lastStorageWarningAt = now;
  let detail = "";
  try {
    // Measure what's ACTUALLY in localStorage for this site right now —
    // this app's own save plus anything else sharing that same small
    // per-origin space — not a different subsystem's unrelated quota.
    let totalChars = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      totalChars += (k?.length || 0) + (localStorage.getItem(k)?.length || 0);
    }
    const totalKB = (totalChars / 1024).toFixed(0);
    const payloadKB = payloadBytes ? (payloadBytes / 1024).toFixed(0) : null;
    detail = ` This save attempt was ${payloadKB ? `${payloadKB}KB, and this` : "This"} device's local storage for this site currently holds about ${totalKB}KB total (browsers typically allow roughly 5,000-10,000KB per site here, separate from your device's own free space).`;
  } catch(e) { /* fall through without the detail rather than block the warning */ }
  // Proactively check for the KNOWN, common cause — leftover oversized
  // photos saved the old way, from before this was fixed — rather than
  // just describing the general problem and hoping the person remembers
  // there's a separate menu item for it. If any exist, say so directly and
  // give a one-tap way to fix it right here, in the warning itself.
  let cleanupBit = "";
  let embeddedCount = 0;
  try {
    if (typeof findEmbeddedPhotos === "function") {
      embeddedCount = findEmbeddedPhotos().length;
      if (embeddedCount > 0) {
        cleanupBit = ` This device has ${embeddedCount} photo${embeddedCount===1?"":"s"} saved the old, oversized way, which is very likely the actual cause — tap here to fix ${embeddedCount===1?"it":"them"} now.`;
      }
    }
  } catch(e) {}
  setSync("⚠ Couldn't save to this device — tap for details", "err");
  if (showFullToast) {
    if (embeddedCount > 0) {
      // A known, fixable cause was found — build the toast directly (same
      // approach as the "new version ready" prompt in index.html) so it can
      // be tapped to run the fix immediately, rather than just describing
      // where to go find it and hoping that's remembered later.
      const t = document.createElement("div");
      t.className = "toast toast-err";
      t.setAttribute("role", "status");
      t.style.cursor = "pointer";
      t.textContent = `This device just refused to save a change locally.${detail}${cleanupBit}`;
      t.addEventListener("click", () => { if (typeof cleanUpEmbeddedPhotos === "function") cleanUpEmbeddedPhotos(); });
      let host = document.getElementById("toast-host");
      if (!host) { host = document.createElement("div"); host.id = "toast-host"; document.body.appendChild(host); }
      host.appendChild(t);
      requestAnimationFrame(() => t.classList.add("in"));
      setTimeout(() => { t.classList.remove("in"); setTimeout(() => t.remove(), 260); }, 20000);
    } else {
      toast(`This device just refused to save a change locally (error: ${errName}).${detail} Your change will still try to reach the cloud, so it's not lost there — but please screenshot this message and the More → log if it keeps happening, so the real cause can be found rather than guessed at again.`, "err", 14000);
    }
  }
}
function saveLocal() {
  const payload = JSON.stringify({ pigs, pairings, activity, snapshots, locations });
  const write = () => localStorage.setItem(LOCAL_KEY, payload);
  try {
    write();
    addLog(`Saved locally (${pigs.length} pigs, ${pairings.length} pairings, ${activity.length} activity entries)`);
    return true;
  } catch(e) {
    addLog(`Local save error: ${e.name} — ${e.message} — payload was ${(payload.length/1024).toFixed(0)}KB`);
    const quota = e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22;
    if (!quota) { reportStorageFailure(e.name, payload.length); return false; }
    // Shed the least-critical data and retry once — this genuinely helps if
    // the device is near a real, small quota ceiling, but does nothing if
    // storage is blocked outright (e.g. Private Browsing) — that retry will
    // fail identically.
    snapshots = snapshots.slice(-150);
    activity = activity.slice(-60);
    try { write(); addLog("Recovered from quota error by trimming history"); return true; }
    catch(_) {}
    reportStorageFailure(e.name, payload.length);
    return false;
  }
}
function loadLocal() {
  try {
    const local = localStorage.getItem(LOCAL_KEY);
    if (local) {
      const parsed = JSON.parse(local);
      // Backward compatible: very old local saves were a plain pigs array
      if (Array.isArray(parsed)) {
        pigs = parsed.filter(p => p && typeof p === "object");
        pairings = []; activity = [];
        addLog(`Loaded ${pigs.length} pigs from local storage (legacy format)`);
        return true;
      }
      if (parsed && Array.isArray(parsed.pigs) && parsed.pigs.length > 0) {
        pigs = parsed.pigs.filter(p => p && typeof p === "object");
        pairings = Array.isArray(parsed.pairings) ? parsed.pairings : [];
        activity = Array.isArray(parsed.activity) ? parsed.activity : [];
        snapshots = Array.isArray(parsed.snapshots) ? parsed.snapshots : [];
        locations = Array.isArray(parsed.locations) ? parsed.locations : [];
        addLog(`Loaded ${pigs.length} pigs, ${pairings.length} pairings, ${activity.length} activity entries from local storage`);
        return true;
      }
    }
  } catch(e) { addLog(`Local load error: ${e.message}`); }
  return false;
}

// ── Init ──────────────────────────────────────────────────────────────────────
// Entry point called once the page loads. It no longer starts the app
// directly — first it checks whether this device already has a valid,
// signed-in Supabase session. If not, the login gate is shown and the rest
// of boot is held back entirely: nothing here should reach the herd's data
// (locally or in the cloud) before someone has actually signed in, since
// with Row Level Security on, the cloud calls would just fail anyway, and
// showing the app shell first would leak that there IS data even to someone
// who can't sign in. bootAppAfterAuth() (below) is what actually runs the
// boot sequence, and js/00-auth.js calls it directly the moment a sign-in
// succeeds, so this device never needs a manual reload after logging in.
async function init() {
  addLog(`Herd Manager ${APP_VERSION} starting`);
  const stamp = document.getElementById("build-stamp");
  if (stamp) stamp.textContent = `Version ${APP_VERSION}`;
  const badge = document.getElementById("ver-badge");
  if (badge) badge.textContent = APP_VERSION;
  const session = typeof authGetSession === "function" ? await authGetSession() : null;
  if (!session) {
    if (typeof showLoginGate === "function") showLoginGate();
    else addLog("Login gate unavailable — auth module failed to load");
    return;
  }
  await bootAppAfterAuth();
}
async function bootAppAfterAuth() {
  try { localStorage.removeItem("gp_pre_import_backup"); } catch(e) {}   // old full-herd copy that doubled storage use
  navGo("herd");
  setSync("Loading…", "busy");
  bootGateOpen = false;                       // see "START-UP GATE" above
  const wasDirty = isDirty();                 // real unsynced edits from last session — read BEFORE start-up housekeeping can touch it
  const hadLocal = loadLocal();
  autoPurgeTrash(true);           // B4 — runs on every start, including offline (quiet: local only, never queues an upload)
  if (typeof repairFamilyLinks === "function" && repairFamilyLinks()) saveLocal();
  if (typeof repairLocations === "function" && repairLocations()) saveLocal();
  if (typeof migrateSpeciesField === "function" && migrateSpeciesField()) saveLocal();
  captureSnapshot();               // record today's count locally; cloud sync happens quietly below, never with a prompt
  if (!hadLocal) renderSkeleton(); else renderAll();
  setSync("Connecting to Supabase…", "busy");
  try {
    const syncBase = loadSyncBase();        // read BEFORE cloudRead() moves lastKnownRev
    // Remember what this device last synced against. If the read below fails
    // (offline) a later save still compares against the right revision instead
    // of having no baseline at all.
    if (syncBase) {
      if (typeof syncBase.rev === "number") lastKnownRev = syncBase.rev;
      if (syncBase.at) lastKnownUpdatedAt = syncBase.at;
    }
    const cloud = await cloudRead();
    // Unsynced edits from a previous session (offline, or closed mid-debounce).
    // Never silently replace them with the cloud copy.
    if (hadLocal && wasDirty && cloud && cloud.pigs && cloud.pigs.length > 0) {
      const cloudMoved = !syncBase ? true
        : (typeof syncBase.rev === "number" && lastKnownRev !== null) ? syncBase.rev !== lastKnownRev
        : syncBase.at !== lastKnownUpdatedAt;
      let keepLocal = true;
      if (cloudMoved) {
        keepLocal = await confirmSheet({
          title: "Changes on two devices",
          body: "This device has changes that never reached the cloud, and the cloud has changed since. Keep this device's changes (overwrites the cloud copy), or load the cloud version (discards the unsynced changes here)?",
          confirmLabel: "Keep this device's", cancelLabel: "Load cloud version", danger: true
        });
      }
      if (keepLocal) {
        if (cloudMoved) await captureSafetyCopy("Cloud copy replaced by this device's unsynced changes", safetyFromCloud(cloud), "guard");
        addLog("Unsynced local changes found — keeping them and syncing");
        renderAll();
        pendingSave = true;
        bootGateOpen = true;
        if (cloudMoved) shrinkGuardWaived = true;    // they just explicitly chose this device's copy
        await flushSave();
        return;
      }
      await captureSafetyCopy("This device's unsynced changes (you chose the cloud copy)", null, "guard");
      pendingSave = false; clearTimeout(saveTimer);    // the discarded edits must not upload by themselves
      setDirty(false);
    }
    if (cloud && cloud.pigs && cloud.pigs.length > 0) {
      if (hadLocal) await safetyBeforeReplace("Before loading the cloud copy", cloud);    // keep what this device had, in case the cloud copy is the wrong one
      pigs = cloud.pigs.filter(p => p && typeof p === "object");
      pairings = cloud.pairings || [];
      activity = cloud.activity || [];
      snapshots = cloud.snapshots || [];
      if (Array.isArray(cloud.locations)) locations = cloud.locations;   // keep local ones if the cloud copy predates the field
      adoptCloudHerdDetails(cloud);
      saveSyncBase(); setDirty(false);
      addLog(`Cloud loaded: ${pigs.length} pigs, ${pairings.length} pairings, ${activity.length} activity entries, ${snapshots.length} snapshots`);
      autoPurgeTrash();
      if (typeof repairFamilyLinks === "function" && repairFamilyLinks()) { saveLocal(); }
      if (typeof repairLocations === "function" && repairLocations()) { saveLocal(); }
      if (typeof migrateSpeciesField === "function" && migrateSpeciesField()) { saveLocal(); }
      // FIX — this used to call save(), which can trigger the conflict-guard
      // dialog purely from OPENING the app (whoever opens second on a given
      // day gets asked to resolve a "conflict" against nothing). The daily
      // snapshot is low-stakes, silently-mergeable data: write it straight to
      // the cloud without the interactive guard, and never block the user.
      if (captureSnapshot()) { saveLocal(); silentSnapshotSync(); }
      saveLocal();
      renderAll();
      setSync("✓ Synced", "ok");
    } else if (!cloud) {
      // Table doesn't exist yet — need to create it
      addLog("No data in cloud yet — will create on first save");
      if (!hadLocal) renderAll(); // clear skeleton even if cloud is empty
      setSync("✓ Ready (first use)", "ok");
    } else {
      addLog("Cloud returned empty data");
      if (!hadLocal) renderAll();
      setSync("✓ Synced (empty)", "ok");
    }
  } catch(e) {
    addLog(`Cloud error: ${e.message}`);
    if (!hadLocal) renderAll(); // clear skeleton, fall back to whatever pigs holds (likely empty)
    // Check if table missing (404 or relation does not exist)
    if (e.message.includes("404") || e.message.includes("relation") || e.message.includes("does not exist")) {
      addLog("Table 'herd' not found — see setup instructions");
      setSync("⚠ Setup needed — tap for details", "err");
      // Show setup instructions
      setTimeout(() => {
        confirmSheet({ title: "One-time setup needed", body: "The 'herd' table doesn't exist yet. Open your Supabase dashboard \u2192 SQL Editor and create it, then refresh this page. Full SQL is in the setup notes.", confirmLabel: "Got it", cancelLabel: "Dismiss" });
      }, 500);
    } else {
      setSync("⚠ Offline — tap for details", "err");
    }
  } finally {
    // Decision made (or the read failed): uploads may now flow. Anything that
    // queued during start-up goes up now, from the correct data.
    bootGateOpen = true;
    if (pendingSave) setTimeout(() => flushSave(), 0);
  }
}

// ── Save ──────────────────────────────────────────────────────────────────────
let pendingSave = false;
// START-UP GATE. Until bootAppAfterAuth has read the cloud copy and decided what
// to do with it, nothing may be uploaded: at that moment this device may be
// holding an OUT-OF-DATE copy (days or weeks old), and any save() that fired
// during start-up used to upload it, overwriting the family's real data.
// Edits queue normally (pendingSave) and go up once the gate opens.
let bootGateOpen = false;

function save() {
  captureSnapshot();
  const localOk = saveLocal();
  pendingSave = true;
  setDirty(true);
  clearTimeout(saveTimer);
  // Don't stomp a genuine "device storage full" warning that saveLocal() may
  // have just set — only show "Saving…" when the local write actually
  // succeeded. The change still gets queued for cloud sync either way (cloud
  // storage is entirely separate from this device's local quota), but the
  // person should see the real local-storage problem, not have it silently
  // overwritten a moment later by an unrelated "Saving…"/"Synced" message.
  if (localOk) setSync("Saving…", "busy");
  saveTimer = setTimeout(() => flushSave(), 1500);
}
// B1 — the debounce means a close/background inside 1.5s used to lose the cloud
// write silently. flushSave() is now also called when the page is hidden.
async function flushSave() {
  if (!bootGateOpen) return;            // still deciding between this device's copy and the cloud's
  if (!pendingSave) return;
  clearTimeout(saveTimer);
  pendingSave = false;
  try {
    await cloudWrite(pigs, pairings, activity);
    if (!pendingSave) setDirty(false);   // nothing newer queued while we were uploading
    setSync("✓ Synced", "ok");
    addLog("Cloud save OK");
  } catch(e) {
    if (e.message === "CONFLICT_PULLED") {
      addLog("Sync conflict — pulled partner's version instead of overwriting");
      setDirty(false);
      setSync("✓ Loaded partner's changes", "ok");
      return;
    }
    pendingSave = true; // keep it queued for the next attempt
    addLog(`Cloud save failed: ${e.message}`);
    setSync("⚠ Saved locally only — tap for details", "err");
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { flushSave(); return; }
  // ── Stale-session guard ────────────────────────────────────────────────
  // Fixes: a phone left open for hours (never fully closed) keeps its
  // lastKnownUpdatedAt frozen from whenever the app was last loaded, even
  // though the cloud may have moved on in the meantime. The person then
  // edits a pig, saves, and hits a conflict dialog that feels random —
  // because from their screen's point of view, nothing changed.
  // Fix: whenever the tab becomes visible again, and there's nothing of
  // theirs waiting to be saved, quietly re-check the cloud. If it moved on
  // AND they haven't started typing into anything, just pull the update in
  // silently — no dialog, nothing to acknowledge, exactly like reopening a
  // fresh copy of the app. If they're mid-edit, warn instead of surprising
  // them later at save time.
  onTabVisibleAgain();
});
async function onTabVisibleAgain() {
  if (pendingSave) return;               // they have unsaved work — never touch it
  if (document.querySelector(".ov.open, .sheet.open")) {
    // A form or sheet is open — don't refresh under them, just flag it
    checkStaleSilently(true);
    return;
  }
  await checkStaleSilently(false);
}
async function checkStaleSilently(warnOnly) {
  try {
    const cur = await supaReq("GET", "/herd?id=eq.1&select=updated_at");
    const curAt = Array.isArray(cur) && cur[0] ? cur[0].updated_at : null;
    if (!curAt || !lastKnownUpdatedAt || curAt === lastKnownUpdatedAt) return; // up to date
    if (warnOnly) {
      toast(`Your partner made changes elsewhere \u2014 finish here, then reopen this ${speciesNoun(activeSpecies)} to see the latest`, "err", 5000);
      return;
    }
    await forceCloudPull(true);
    addLog("Caught up automatically after being reopened (session was stale)");
  } catch(e) {
    // Offline or request failed — leave things as they are, no dialog needed
  }
}
window.addEventListener("pagehide", () => {
  // The old keepalive-fetch here bypassed the conflict guard and is capped at
  // 64KB by browsers (a real herd is larger), so it silently saved nothing.
  // The dirty flag (setDirty in save()) now guarantees unsynced edits are
  // recovered on next launch, so this is just a best-effort flush.
  if (pendingSave) flushSave();
});

// ── Force pull ────────────────────────────────────────────────────────────────
let lastPullSummary = "";
async function forceCloudPull(silent) {
  // Never overwrite edits that haven't reached the cloud yet.
  if (pendingSave) {
    await flushSave();
    if (pendingSave) {
      if (!silent) toast("You have changes that haven\u2019t synced yet \u2014 try again once they have", "err", 4000);
      return;
    }
  }
  setSync("Pulling…", "busy");
  try {
    const cloud = await cloudRead();
    if (cloud && cloud.pigs && cloud.pigs.length > 0) {
      // Work out what actually changed so the user gets a meaningful message
      const before = new Map(pigs.map(p => [p.id, JSON.stringify(p)]));
      const incoming = cloud.pigs.filter(p => p && typeof p === "object");
      let added = 0, changed = 0;
      incoming.forEach(p => {
        const prev = before.get(p.id);
        if (prev === undefined) added++;
        else if (prev !== JSON.stringify(p)) changed++;
      });
      const removed = [...before.keys()].filter(id => !incoming.some(p => p.id === id)).length;
      await safetyBeforeReplace("Before pulling the latest from the cloud", cloud);
      pigs = incoming;
      pairings = cloud.pairings || [];
      activity = cloud.activity || [];
      snapshots = cloud.snapshots || [];
      if (Array.isArray(cloud.locations)) locations = cloud.locations;
      adoptCloudHerdDetails(cloud);
      saveSyncBase(); setDirty(false);
      if (typeof repairFamilyLinks === "function") repairFamilyLinks();
      if (typeof repairLocations === "function") repairLocations();
      lastPullSummary = [
        added ? `${added} added` : null,
        changed ? `${changed} updated` : null,
        removed ? `${removed} removed` : null
      ].filter(Boolean).join(", ") || "no changes";
      saveLocal(); renderAll();
      setSync("✓ Synced", "ok");
      addLog(`Pulled ${pigs.length} pigs, ${pairings.length} pairings from cloud`);
      if (!silent) toast(`Synced \u2713 \u2014 ${lastPullSummary}`);
    }
  } catch(e) {
    addLog(`Pull failed: ${e.message}`);
    setSync("⚠ Pull failed — tap for details", "err");
    if (!silent) toast("Couldn\u2019t reach the cloud \u2014 check your connection", "err", 4000);
  }
}

// ── Activity log ──────────────────────────────────────────────────────────────
// Records a short trail of who-did-what so two editors can see recent changes
async function silentSnapshotSync() {
  try {
    const cur = await supaReq("GET", "/herd?id=eq.1&select=data,updated_at,rev");
    const row = Array.isArray(cur) && cur[0] ? cur[0] : null;
    const cloudData = row ? row.data : {};
    const cloudRev = row && typeof row.rev === "number" ? row.rev : null;
    // Merge just the snapshots array into whatever is currently in the cloud,
    // rather than overwriting pigs/pairings/activity with our local copy —
    // this can never clobber a partner's concurrent edit.
    const merged = { ...cloudData, snapshots };
    // Quiet by design: it does NOT bump `rev` (so the partner never gets a
    // "changes on another device" prompt just because a daily snapshot landed)
    // and keeps `updated_at` as it was. But it is still CONDITIONAL — one
    // UPDATE ... WHERE rev = <what I just read> — so if the partner saved
    // between our read and this write, it matches zero rows and we simply skip
    // (the snapshots ride along with the next real save anyway). It used to be
    // a blind upsert, which could overwrite a save made in that gap.
    if (!row || cloudRev === null) { addLog("Snapshot sync skipped: nothing in the cloud to merge into yet"); return; }
    const nextRev = cloudRev;
    const updated = await supaReq("PATCH", `/herd?id=eq.1&rev=eq.${cloudRev}`,
      { data: merged, updated_at: row.updated_at }, { Prefer: "return=representation" });
    if (!(Array.isArray(updated) && updated.length === 1)) { addLog("Snapshot sync skipped: the cloud changed first"); return; }
    lastKnownRev = nextRev;
    if (row) lastKnownUpdatedAt = row.updated_at;
    saveSyncBase();
    addLog("Daily snapshot synced quietly (no conflict check needed)");
  } catch(e) {
    addLog(`Snapshot sync skipped: ${e.message}`);
  }
}
function logActivity(text) {
  // Collapse near-identical consecutive entries — editing one pig used to log
  // "profile updated" and "family connections updated" seconds apart, which
  // buried the genuinely interesting events.
  const now = Date.now();
  const head = activity[0];
  if (head && head.text === text && (now - new Date(head.ts).getTime()) < 120000) {
    head.ts = new Date(now).toISOString();
    return;
  }
  const subjectOf = s => {
    // Strip any leading emoji / HTML entity, then take the name before "'s "
    // Remove any inline-SVG icon markup FIRST. Without this the regex below ate
    // just the leading "<" of "<svg ...>", leaving "svg xmlns=..." to be taken as
    // part of the name and written back as visible text in Recent activity.
    const cleaned = String(s).replace(/<[^>]*>/g, "").replace(/^\s*(?:&#\d+;|[^A-Za-z0-9])+\s*/, "");
    const m = cleaned.match(/^(.+?)['\u2019]s\s/);
    return m ? m[1].trim() : null;
  };
  const subject = subjectOf(text);
  if (head && subject) {
    const headSubject = subjectOf(head.text);
    if (headSubject && headSubject === subject && (now - new Date(head.ts).getTime()) < 60000) {
      head.text = `${subject}'s profile was updated`;
      head.ts = new Date(now).toISOString();
      return;
    }
  }
  activity.unshift({ text, ts: new Date(now).toISOString() });
  if (activity.length > 100) activity.length = 100;
}
