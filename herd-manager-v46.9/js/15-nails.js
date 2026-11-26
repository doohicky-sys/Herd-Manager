// ── Nail clipping ────────────────────────────────────────────────────────
// Clips are ordinary health-log entries (type "nails", see HEALTH_TYPES in
// 13-health.js), so they persist, sync, back up and import exactly like every
// other health record. This file only adds the maths and the UI on top:
//
//   • per animal: last clip, next due date, status
//   • herd-wide:  average interval + how many are due / overdue
//
// How "next due" is chosen
//   1. Two or more clips on record → the MEDIAN gap between recent clips
//      (median, so one forgotten month doesn't skew it), clamped to between
//      half and double the species default so a typo can't produce nonsense.
//   2. Otherwise → the species default (SPECIES_CONFIG[...].nailDays).
//   3. Species with nailDays === null (gerbils, horses) have no routine
//      schedule: we still keep history, but status is "as needed".
// Nail growth varies between individuals — the UI says so.

const NAIL_SOON_DAYS = 7;   // "Due soon" window, same threshold as Needs Attention elsewhere

function nailDayNum(iso) {            // local-midnight day number, DST-safe
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return NaN;
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
}
function nailTodayNum() { return nailDayNum(localISODate()); }
function nailDayToISO(n) { return new Date(n * 86400000).toISOString().slice(0, 10); } // n is a UTC-day number, so this is exact

function nailClipsFor(p) {
  return healthLogFor(p).filter(h => h.type === "nails" && !isNaN(nailDayNum(h.d)))
    .slice().sort((a, b) => String(a.d).localeCompare(String(b.d)));
}
function nailIntervalsFor(p) {
  const c = nailClipsFor(p), out = [];
  for (let i = 1; i < c.length; i++) {
    const gap = nailDayNum(c[i].d) - nailDayNum(c[i - 1].d);
    if (gap > 0) out.push(gap);       // same-day duplicates aren't an interval
  }
  return out;
}
function nailMedian(arr) {
  if (!arr.length) return null;
  const a = arr.slice().sort((x, y) => x - y), m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
}
// → { status, lastClip, intervalDays, basis, nextDue, daysUntil, clips }
//   status: "asneeded" | "never" | "overdue" | "soon" | "ontrack"
function nailPlan(p) {
  const clips = nailClipsFor(p);
  const def = speciesConfig(p.species).nailDays;
  const last = clips.length ? clips[clips.length - 1].d : null;
  const base = { clips, lastClip: last, intervalDays: null, basis: null, nextDue: null, daysUntil: null };
  if (def == null) return { ...base, status: "asneeded" };
  if (!last) return { ...base, status: "never", intervalDays: def, basis: "default" };
  const own = nailMedian(nailIntervalsFor(p).slice(-4));
  let interval = def, basis = "default";
  if (own != null) { interval = Math.max(Math.round(def / 2), Math.min(def * 2, own)); basis = "history"; }
  const dueNum = nailDayNum(last) + interval;
  const daysUntil = dueNum - nailTodayNum();
  const status = daysUntil < 0 ? "overdue" : daysUntil <= NAIL_SOON_DAYS ? "soon" : "ontrack";
  return { ...base, status, intervalDays: interval, basis, nextDue: nailDayToISO(dueNum), daysUntil };
}
const NAIL_STATUS_LABEL = { asneeded: "As needed", never: "No clips yet", overdue: "Overdue", soon: "Due soon", ontrack: "On track" };
function nailBadge(p) { const pl = nailPlan(p); return pl.status === "asneeded" && !pl.clips.length ? "" : NAIL_STATUS_LABEL[pl.status]; }

function nailWhen(days) {
  if (days > 1) return `in ${days} days`;
  if (days === 1) return "tomorrow";
  if (days === 0) return "today";
  return `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago`;
}
function nailCardHTML(p) {
  const pl = nailPlan(p), cfg = speciesConfig(p.species);
  let headline, sub;
  if (pl.status === "asneeded") {
    headline = "As needed";
    sub = `${xe(cfg.label)}s don&#8217;t usually need a routine clip &mdash; check now and then, and log one if it&#8217;s overgrown.`;
  } else if (pl.status === "never") {
    headline = "No clips recorded";
    sub = `A typical ${xe(cfg.label.toLowerCase())} gets one about every ${pl.intervalDays} days. Log the first one to start tracking.`;
  } else {
    headline = pl.status === "overdue" ? `Overdue by ${Math.abs(pl.daysUntil)} day${Math.abs(pl.daysUntil) === 1 ? "" : "s"}`
             : pl.status === "soon" ? `Due ${nailWhen(pl.daysUntil)}` : `Next clip in ${pl.daysUntil} days`;
    sub = `Last clipped ${xe(pl.lastClip)} &middot; about every ${pl.intervalDays} days (${pl.basis === "history" ? "from this animal&#8217;s own history" : "typical for the species &mdash; log a second clip to personalise"}).`;
  }
  const recent = pl.clips.slice(-5).reverse();
  return `
  <div class="ig-card">
    <div class="wt-head"><div>
      <div class="wt-now" style="font-size:var(--fs-xl)">${headline}</div>
      <div class="wt-when">${sub}</div>
    </div></div>
    ${recent.length ? `<div class="wt-list">${recent.map(h => `<div class="wt-row"><span>${xe(h.d)}${h.note ? ` &mdash; ${xe(h.note)}` : ""}</span><button class="btn btnsm" onclick="deleteHealthEntry('${xe(p.id)}','${xe(h.id)}');cov('ov-edit');openDetail('${xe(p.id)}')" aria-label="Delete this clip record">&#10005;</button></div>`).join("")}</div>` : ""}
    <div class="ig-free" style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn btnp btnsm" onclick="nailClipToday('${xe(p.id)}')">${icon("scissors", 16)} Clipped today</button>
      <button class="btn btnsm" onclick="openNailAdd('${xe(p.id)}')">Log another date</button>
    </div>
    <div class="ig-free" style="color:var(--text2);font-size:12px">A general guide only &mdash; nail growth varies between individuals.</div>
  </div>`;
}
function nailClipToday(pigId) {
  const e = addHealthEntry(pigId, "nails", localISODate(), "", null);
  if (!e) return;
  cov("ov-edit"); openDetail(pigId); toast("Nail clip logged \u2713");
}
function openNailAdd(pigId) {
  const p = pigs.find(x => x.id === pigId); if (!p) return;
  cov("ov-detail");
  document.getElementById("me").innerHTML = `
    <button class="mc" onclick="cov('ov-edit');openDetail('${xe(pigId)}')" aria-label="Close">&#10005;</button>
    <div class="mt">Log a nail clip &mdash; ${xe(p.n)}</div>
    <div class="f"><label for="nl-date">Date</label><input type="date" id="nl-date" value="${localISODate()}" max="${localISODate()}"></div>
    <div class="f"><label for="nl-note">Note (optional)</label><textarea id="nl-note" placeholder="e.g. Front feet only"></textarea></div>
    <div class="ma">
      <button class="btn btnsm" onclick="cov('ov-edit');openDetail('${xe(pigId)}')">Cancel</button>
      <button class="btn btnp btnsm" onclick="saveNailAdd('${xe(pigId)}')">Save</button>
    </div>`;
  document.getElementById("ov-edit").classList.add("open");
}
function saveNailAdd(pigId) {
  const e = addHealthEntry(pigId, "nails", document.getElementById("nl-date").value, document.getElementById("nl-note").value, null);
  if (!e) return;
  cov("ov-edit"); openDetail(pigId); toast("Nail clip logged \u2713");
}

// ── Needs Attention ──────────────────────────────────────────────────────
function nailAttentionItems(active) {
  const out = [];
  (active || []).forEach(p => {
    const pl = nailPlan(p);
    if (pl.status === "overdue") out.push({ icon: icon("scissors", 16), pigId: p.id, action: "openDetail",
      text: `${xe(p.n)}'s nails are ${Math.abs(pl.daysUntil)} day${Math.abs(pl.daysUntil) === 1 ? "" : "s"} overdue` });
    else if (pl.status === "soon") out.push({ icon: icon("scissors", 16), pigId: p.id, action: "openDetail",
      text: `${xe(p.n)}'s nails are due ${nailWhen(pl.daysUntil)}` });
  });
  return out;
}

// ── Herd insights (dashboard tile, current species) ──────────────────────
function nailInsights(active) {
  const def = active.length ? speciesConfig(active[0].species).nailDays : null;
  const all = [];
  let overdue = 0, soon = 0, never = 0, tracked = 0;
  active.forEach(p => {
    const pl = nailPlan(p);
    if (pl.status === "asneeded") return;
    tracked++;
    if (pl.status === "overdue") overdue++; else if (pl.status === "soon") soon++; else if (pl.status === "never") never++;
    nailIntervalsFor(p).forEach(g => all.push(g));
  });
  const avg = all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : null;
  return { def, tracked, overdue, soon, never, avgInterval: avg, intervals: all.length };
}
function nailInsightsHTML(active) {
  if (!active || !active.length) return "";
  const cfg = speciesConfig(active[0].species);
  const ins = nailInsights(active);
  if (cfg.nailDays == null && !active.some(p => nailClipsFor(p).length)) return "";
  const ok = ins.tracked - ins.overdue - ins.soon - ins.never;
  return `
    <div class="viz-card viz-tile-nails">
      <div class="viz-cap">Nail care</div>
      <div class="viz-hero-row">
        <div class="viz-num">${ins.overdue + ins.soon}</div>
        <div class="viz-note">need a clip soon${ins.overdue ? ` &middot; ${ins.overdue} overdue` : ""}</div>
      </div>
      <div class="viz-note">${ok} on track${ins.never ? ` &middot; ${ins.never} never recorded` : ""}</div>
      <div class="viz-note">${ins.avgInterval ? `Average gap between clips: <strong>${ins.avgInterval} days</strong> (${ins.intervals} interval${ins.intervals === 1 ? "" : "s"})` : (ins.def ? `No clip history yet &mdash; using the typical ${ins.def}-day guide` : "")}</div>
    </div>`;
}
