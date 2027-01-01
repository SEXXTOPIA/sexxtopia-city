/* next4rcade — game editor for NextBoxIT games (projects: Sexxtopia City, Dpiz/KDot, …)
 * Data lives in Supabase (PlexstormEvolved), tables city_ed_* (every row has project_id); media in the private "city-editor" bucket.
 * Model: map points (cue variables) → sequences (trigger + time/weather filter) → ordered steps (video | dialogue).
 */
{
const C = window.CITY_EDITOR;
const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey);

const SLOTS = [["any","Any time"],["dawn","Dawn 5–7"],["morning","Morning 7–11"],["noon","Noon 11–2"],["afternoon","Afternoon 2–5"],["dusk","Dusk 5–8"],["night","Night 8–5"]];
const WEATHER = [["any","Any weather"],["clear","Clear"],["rain","Rain"],["thunder","Thunder"],["snow","Snow"]];
const TRIGGERS = [["arrive","arrives at"],["leave","leaves"],["interact","interacts with"],["enter_region","enters the region of"],["manual","is sent by game code to"]];
const KINDS = ["district","location","building","floor","room","route"];
// No accept= on file inputs: on phones it forces the Photos picker. Check the type here instead.
const EXT_MIME = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac" };
const VIDEO_RE = /^video\/(mp4|webm|quicktime)$/, AUDIO_RE = /^audio\/(mpeg|mp3|wav|x-wav|wave|vnd\.wave|ogg|mp4|x-m4a|aac)$/, IMAGE_RE = /^image\/(png|jpeg|webp)$/;
const isAudio = m => AUDIO_RE.test(m || "");
const mimeOf = f => (f.type && f.type !== "application/octet-stream" ? f.type : EXT_MIME[(f.name.split(".").pop() || "").toLowerCase()] || f.type || "");
const MAX_BYTES = 50 * 1024 * 1024; // Supabase free-plan upload cap
const label = (list, v) => (list.find(x => x[0] === v) || [v, v])[1];

const S = { projects: [], P: null, me: null, points: [], videos: [], seqs: [], cur: null, steps: [], dirty: false, queue: [], screens: [], ai: [], aiCur: null };
const SCREENS = [
  { key: "intro_movie", name: "Intro movie", kind: "video", matrix: false, help: "Plays when a player picks New. Over 50 MB? Add it as parts; they play back to back." },
  { key: "intro_soundtrack", name: "Intro soundtrack", kind: "audio", matrix: false, help: "Plays with the intro movie from its first frame. Over 50 MB? Add parts; they play back to back." },
  { key: "menu_music", name: "Menu music", kind: "audio", matrix: false, help: "Loops under the main menu." },
  { key: "menu_loop", name: "Menu movie loop", kind: "video", matrix: true, help: "Bird's-eye from the clouds behind the main menu, matching real time and weather." },
  { key: "aerial_map_static", name: "Aerial map · still", kind: "image", matrix: true, help: "The still aerial map image players tap to travel." },
  { key: "aerial_map_loop", name: "Aerial map · movie loop", kind: "video", matrix: true, help: "Looping aerial footage behind the map." }
];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const opts = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(t)}</option>`).join("");
const uid = () => crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
const fmtSize = b => b == null ? "" : b > 1e9 ? (b / 1e9).toFixed(2) + " GB" : (b / 1e6).toFixed(1) + " MB";
const fmtDur = s => s == null ? "" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const pointName = id => (S.points.find(p => p.id === id) || {}).name || id || "No map point";
const videoById = id => S.videos.find(v => v.id === id);
const proj = () => S.projects.find(p => p.id === S.P) || {};
const useSlots = () => proj().settings?.time_slots !== false, useWeather = () => proj().settings?.weather !== false;
const onlyVideos = () => S.videos.filter(v => !isAudio(v.mime)), onlyAudio = () => S.videos.filter(v => isAudio(v.mime));

function toast(msg, ms = 2600) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, ms); }
function fail(e) { console.error(e); toast("Error: " + (e?.message || e), 5000); }
function modal(html) { $("sheet").innerHTML = html; $("modal").hidden = false; }
function closeModal() { $("sheet").querySelectorAll("video, audio").forEach(v => { v.pause(); v.removeAttribute("src"); v.load(); }); $("modal").hidden = true; $("sheet").innerHTML = ""; }
$("modal").addEventListener("click", e => { if (e.target.id === "modal" || e.target.dataset.close != null) closeModal(); });

/* ---------- City clock (Eastern, six fixed slots) ---------- */
function citySlot(d = new Date()) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", hour12: false }).formatToParts(d);
  const h = +p.find(x => x.type === "hour").value % 24, m = p.find(x => x.type === "minute").value;
  const slot = h >= 5 && h < 7 ? "dawn" : h >= 7 && h < 11 ? "morning" : h >= 11 && h < 14 ? "noon" : h >= 14 && h < 17 ? "afternoon" : h >= 17 && h < 20 ? "dusk" : "night";
  return { slot, text: `${String(h).padStart(2, "0")}:${m} ET` };
}
function tick() { const c = citySlot(); $("clock").textContent = `City time · ${label(SLOTS, c.slot).split(" ")[0]} · ${c.text}`; }
tick(); setInterval(tick, 30000);

/* ---------- Auth ---------- */
$("loginForm").addEventListener("submit", async e => {
  e.preventDefault(); $("loginErr").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
  if (error) $("loginErr").textContent = error.message; else boot();
});
$("signOut").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });

async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { show("login"); return; }
  const { data: me, error } = await sb.rpc("city_ed_me");
  if (error) return fail(error);
  S.me = me;
  $("signOut").hidden = false;
  const venueOnly = !me.view && (me.venues || []).length > 0; // e.g. a club owner: Venue tab only
  if (!me.view && !venueOnly) { show("denied"); return; }
  $("tabs").hidden = false; $("staffTab").hidden = !me.owner;
  if (venueOnly) {
    document.querySelectorAll("#tabs button").forEach(b => b.hidden = b.dataset.tab !== "venue");
    S.P = "sexxtopia-city";
    await loadAll();
    tab("venue"); return;
  }
  await loadProjects();
  await loadAll();
  const want = location.hash.slice(1);
  tab(["sequences", "videos", "studio", "screens", "map", "interiors", "venue", "ai", "staff"].includes(want) && (want !== "staff" || me.owner) ? want : "sequences");
}
function show(which) {
  ["login", "denied"].forEach(id => $(id).hidden = id !== which);
  document.querySelectorAll(".view").forEach(v => v.hidden = true);
}
function tab(name) {
  if (name !== "studio") studio.leave();
  show(null);
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
  $("v-" + name).hidden = false;
  history.replaceState(null, "", "#" + name);
  ({ sequences: renderSeqList, videos: renderVideos, studio: () => studio.open(), screens: renderScreens, map: renderPoints, interiors: () => venues.openInteriors(), venue: () => venues.openVenue(), ai: renderAiList, staff: renderStaff })[name]();
}
$("tabs").addEventListener("click", e => { const b = e.target.closest("button[data-tab]"); if (!b) return; if (S.dirty && !confirmLeave()) return; if (venues.dirty && !$("v-interiors").hidden && !confirm("Leave this interior without saving?")) return; tab(b.dataset.tab); });
function confirmLeave() { return window.confirm ? confirm("You have unsaved changes to this sequence. Leave anyway?") : true; }

async function loadProjects() {
  const { data, error } = await sb.from("city_ed_projects").select("*").order("sort_order").order("name");
  if (error) throw error;
  S.projects = data;
  let saved = null; try { saved = localStorage.getItem("n4r.project"); } catch {}
  S.P = data.some(p => p.id === saved) ? saved : data[0]?.id;
  renderProjSel();
}
function renderProjSel() {
  const sel = $("projSel");
  sel.innerHTML = S.projects.map(p => `<option value="${esc(p.id)}"${p.id === S.P ? " selected" : ""}>${esc(p.name)}</option>`).join("") +
    (S.me?.owner ? `<option disabled>──────────</option><option value="__settings">Project settings…</option><option value="__new">+ New project…</option>` : "");
  sel.hidden = false;
  document.body.classList.toggle("no-slots", !useSlots());
  document.body.classList.toggle("no-weather", !useWeather());
  document.title = `${proj().name || "Project"} · next4rcade`;
}
$("projSel").addEventListener("change", async e => {
  const v = e.target.value;
  if (v === "__new" || v === "__settings") { e.target.value = S.P; return editProject(v === "__new" ? null : proj()); }
  if (S.dirty && !confirmLeave()) { e.target.value = S.P; return; }
  await switchProject(v);
});
async function switchProject(id) {
  S.P = id; try { localStorage.setItem("n4r.project", id); } catch {}
  S.cur = null; S.steps = []; S.dirty = false; S.aiCur = null; S.queue = [];
  renderProjSel();
  await loadAll(); fillVideoFilters(); renderQueue();
  const cur = document.querySelector("#tabs button.on")?.dataset.tab || "sequences";
  tab(cur);
  toast(`Opened ${proj().name}`);
}
function editProject(p) {
  const isNew = !p; p = p || { id: "", name: "", description: "", settings: { time_slots: false, weather: false } };
  modal(`<div class="row between"><h3>${isNew ? "New project" : "Project settings"}</h3><button class="small ghost" data-close>Close</button></div>
    <div class="fields">
      <label>Name<input id="pjName" value="${esc(p.name)}" placeholder="e.g. Enchanted Encounters"></label>
      <label>ID (lowercase, permanent)<input id="pjId" value="${esc(p.id)}" ${isNew ? "" : "disabled"} placeholder="enchanted-encounters"></label>
    </div>
    <label>Description<textarea id="pjDesc">${esc(p.description || "")}</textarea></label>
    <div class="row" style="margin-top:10px">
      <label class="row" style="color:var(--ink)"><input type="checkbox" id="pjSlots" style="width:auto;min-height:0"${p.settings?.time_slots !== false ? " checked" : ""}> Uses real time of day (Dawn…Night)</label>
      <label class="row" style="color:var(--ink)"><input type="checkbox" id="pjWeather" style="width:auto;min-height:0"${p.settings?.weather !== false ? " checked" : ""}> Uses weather</label>
    </div>
    <p class="err" id="pjErr"></p>
    <div class="bar"><button class="primary" id="pjSave">${isNew ? "Create project" : "Save"}</button></div>`);
  $("pjName").addEventListener("input", () => { if (isNew && !$("pjId")._t) $("pjId").value = $("pjName").value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40); });
  $("pjId").addEventListener("input", () => $("pjId")._t = true);
  $("pjSave").addEventListener("click", async () => {
    const row = { name: $("pjName").value.trim(), description: $("pjDesc").value || null, settings: { ...(p.settings || {}), time_slots: $("pjSlots").checked, weather: $("pjWeather").checked } };
    if (!row.name) return $("pjErr").textContent = "Give the project a name.";
    let r;
    if (isNew) { row.id = $("pjId").value.trim(); if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(row.id)) return $("pjErr").textContent = "ID: lowercase letters, numbers and dashes."; row.sort_order = S.projects.length + 1; r = await sb.from("city_ed_projects").insert(row).select().single(); }
    else r = await sb.from("city_ed_projects").update(row).eq("id", p.id).select().single();
    if (r.error) return $("pjErr").textContent = r.error.message;
    S.projects = S.projects.filter(x => x.id !== r.data.id).concat(r.data).sort((a, b) => a.sort_order - b.sort_order);
    closeModal();
    if (isNew) await switchProject(r.data.id); else { renderProjSel(); const cur = document.querySelector("#tabs button.on")?.dataset.tab || "sequences"; tab(cur); toast("Saved"); }
  });
}
async function loadAll() {
  const [p, v, s, sc, ai] = await Promise.all([
    sb.from("city_ed_map_points").select("*").eq("project_id", S.P).order("sort_order").order("name"),
    sb.from("city_ed_videos").select("*").eq("project_id", S.P).order("created_at", { ascending: false }),
    sb.from("city_ed_sequences").select("*").eq("project_id", S.P).order("updated_at", { ascending: false }),
    sb.from("city_ed_screens").select("*").eq("project_id", S.P).order("part"),
    sb.from("city_ed_ai_instructions").select("*").eq("project_id", S.P).order("priority", { ascending: false }).order("updated_at", { ascending: false })
  ]);
  for (const r of [p, v, s, sc, ai]) if (r.error) throw r.error;
  S.points = p.data; S.videos = v.data; S.seqs = s.data; S.screens = sc.data; S.ai = ai.data;
}
const pointOpts = (sel, blank = "No map point") => `<option value="">${esc(blank)}</option>` +
  [...new Set(S.points.map(p => p.region))].map(r => `<optgroup label="${esc(r)}">` +
    S.points.filter(p => p.region === r).map(p => `<option value="${esc(p.id)}"${p.id === sel ? " selected" : ""}>${esc(p.name)}</option>`).join("") + `</optgroup>`).join("");
const canEdit = () => !!S.me?.edit;

/* ---------- Signed URLs (private bucket) ---------- */
const urlCache = new Map();
async function signed(path) {
  const hit = urlCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await sb.storage.from(C.bucket).createSignedUrl(path, 3600);
  if (error) throw error;
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60e3 });
  return data.signedUrl;
}

/* =================== VIDEOS =================== */
// The picker opens natively from its <label>; tablets block script-triggered pickers on hidden inputs.
for (const id of ["fileIn", "fileInMedia", "fileInAudio"]) $(id).addEventListener("change", e => { const files = [...e.target.files]; e.target.value = ""; if (files.length) { toast(`Adding ${files.length} file${files.length === 1 ? "" : "s"}…`); addFiles(files); } });
const drop = $("drop");
["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", e => addFiles(e.dataTransfer.files));

function probeDuration(file) {
  return new Promise(res => {
    const v = document.createElement("video"); v.preload = "metadata";
    const url = URL.createObjectURL(file);
    v.onloadedmetadata = () => { res(isFinite(v.duration) ? v.duration : null); URL.revokeObjectURL(url); };
    v.onerror = () => { res(null); URL.revokeObjectURL(url); };
    setTimeout(() => { res(null); URL.revokeObjectURL(url); }, 5000); // some tablets never fire either event
    v.src = url;
  });
}
function guessSlot(name) { const n = name.toLowerCase(); return (SLOTS.find(([k]) => k !== "any" && n.includes(k)) || ["any"])[0]; }
function guessWeather(name) { const n = name.toLowerCase(); return (WEATHER.find(([k]) => k !== "any" && n.includes(k)) || ["any"])[0]; }

async function addFiles(files) {
  if (!canEdit()) return toast("Your account can view but not upload.");
  const added = [];
  for (const f of files) {
    const it = { id: uid(), file: f, title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), point: "", slot: guessSlot(f.name), weather: guessWeather(f.name), tags: "", pct: 0, state: "ready", duration: null };
    if (!VIDEO_RE.test(mimeOf(f)) && !AUDIO_RE.test(mimeOf(f))) it.state = "skipped: not a video (MP4, WebM, MOV) or audio file (WAV, MP3, OGG, M4A)" + (f.type ? ` (${f.type})` : "");
    else if (f.size > MAX_BYTES) it.state = AUDIO_RE.test(mimeOf(f)) ? `skipped: ${fmtSize(f.size)} is over the 50 MB limit. Export it as MP3 to shrink it.` : `too big: ${fmtSize(f.size)}. Tap "Auto-split" to cut it into parts under 45 MB.`;
    S.queue.push(it); added.push(it);
  }
  renderQueue();
  $("queue").scrollIntoView({ behavior: "smooth", block: "start" });
  for (const it of added) if (it.state === "ready") { it.duration = await probeDuration(it.file); renderQueue(); }
}
async function splitFile(file, dur, onStatus) {
  const MB = window.Mediabunny, TARGET = 45 * 1024 * 1024;
    // Start with equal slices; any slice that comes out over the cap is cut in half again (bitrate varies through a film).
    const n0 = Math.ceil(file.size / TARGET), todo = [], parts = [];
    for (let k = 0; k < n0; k++) todo.push([k * dur / n0, Math.min(dur, (k + 1) * dur / n0)]);
    let doneLen = 0;
    while (todo.length) {
      const [a, b] = todo.shift();
      onStatus(`splitting… ${Math.round(doneLen / dur * 100)}% (${parts.length} part${parts.length === 1 ? "" : "s"} ready)`, Math.round(doneLen / dur * 100));
      const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
      const target = new MB.BufferTarget();
      const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: "in-memory" }), target });
      const conv = await MB.Conversion.init({ input, output, trim: { start: a, end: b } });
      if (!conv.isValid) throw new Error("this video's format can't be split here");
      await conv.execute();
      const blob = new Blob([target.buffer], { type: "video/mp4" });
      if (blob.size > TARGET + 3 * 1024 * 1024) {
        if (b - a < 2) throw new Error("a 2-second stretch is over 50 MB; export the video at a lower bitrate");
        const mid = (a + b) / 2; todo.unshift([a, mid], [mid, b]); continue;
      }
      parts.push({ blob, start: a, end: b }); doneLen += b - a;
    }
    parts.sort((x, y) => x.start - y.start);
  return parts;
}
async function fileDuration(file) {
  const MB = window.Mediabunny;
  const probe = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  const d = await probe.computeDuration();
  if (!d || !isFinite(d)) throw new Error("couldn't read the video's length");
  return d;
}
/* ---------- Auto-split: cut a big video into parts under 45 MB, without re-encoding when possible ---------- */
async function autoSplit(it) {
  const MB = window.Mediabunny, TARGET = 45 * 1024 * 1024;
  if (!MB?.Conversion) return setQ(it, { state: "failed: this browser can't split video. Use a current Chrome or Edge." });
  try {
    setQ(it, { state: "reading the video…", pct: 0 });
    // Read the length from the file itself; tablets' players often give up on big files.
    let dur = it.duration;
    if (!dur) { const probe = new MB.Input({ source: new MB.BlobSource(it.file), formats: MB.ALL_FORMATS }); dur = await probe.computeDuration(); }
    if (!dur || !isFinite(dur)) throw new Error("couldn't read the video's length");
    it.duration = dur;
    const parts = await splitFile(it.file, dur, (msg, pct) => setQ(it, { state: msg, pct }));
    const base = it.title.trim() || "Video", idx = S.queue.indexOf(it);
    const items = parts.map((p, k) => ({ ...it, id: uid(), file: new File([p.blob], `${base.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-part${k + 1}.mp4`, { type: "video/mp4" }),
      title: `${base} (part ${k + 1} of ${parts.length})`, duration: p.end - p.start, pct: 0, state: "ready" }));
    S.queue.splice(idx, 1, ...items); renderQueue();
    toast(`Split into ${items.length} parts. Tap Upload all.`, 5000);
  } catch (e) { console.error(e); setQ(it, { state: "failed to split: " + (e.message || e), pct: 0 }); }
}
function renderQueue() {
  const q = S.queue;
  $("queue").innerHTML = !q.length ? "" : q.map(it => `
    <div class="qitem" data-q="${it.id}">
      <div class="row between"><b>${esc(it.file.name)}</b><small>${fmtSize(it.file.size)} · ${fmtDur(it.duration)}</small></div>
      <div class="fields">
        <label>Title<input data-k="title" value="${esc(it.title)}"></label>
        <label>Map point<select data-k="point">${pointOpts(it.point)}</select></label>
        <label class="f-slot">Time of day shown<select data-k="slot">${opts(SLOTS, it.slot)}</select></label>
        <label class="f-weather">Weather shown<select data-k="weather">${opts(WEATHER, it.weather)}</select></label>
        <label>Tags (comma separated)<input data-k="tags" value="${esc(it.tags)}" placeholder="idle, travel, kirstein"></label>
      </div>
      <div class="row between"><small class="qstate">${esc(it.state)}</small>${it.state.startsWith("too big") && canEdit() ? `<button class="small primary" data-split>Auto-split</button>` : ""}${it.state === "ready" || it.state.startsWith("too big") || it.state.startsWith("failed") || it.state.startsWith("skipped") ? `<button class="small ghost" data-rm>Remove</button>` : ""}</div>
      <div class="prog"><i style="width:${it.pct}%"></i></div>
    </div>`).join("") + `<div class="bar"><button class="ghost" id="qClear">Clear finished</button><button class="primary" id="qGo">Upload all</button></div>`;
}
$("queue").addEventListener("input", e => { const box = e.target.closest("[data-q]"), k = e.target.dataset.k; if (!box || !k) return; const it = S.queue.find(x => x.id === box.dataset.q); it[k] = e.target.value; });
$("queue").addEventListener("click", e => {
  if (e.target.id === "qGo") uploadAll();
  if (e.target.id === "qClear") { S.queue = S.queue.filter(x => x.state !== "done"); renderQueue(); }
  if (e.target.dataset.split != null) { const it = S.queue.find(x => x.id === e.target.closest("[data-q]").dataset.q); if (it) autoSplit(it); return; }
  if (e.target.dataset.rm != null) { const id = e.target.closest("[data-q]").dataset.q; S.queue = S.queue.filter(x => x.id !== id); renderQueue(); }
});
function setQ(it, patch) { Object.assign(it, patch); const box = document.querySelector(`[data-q="${it.id}"]`); if (box) { box.querySelector(".prog i").style.width = it.pct + "%"; box.querySelector(".qstate").textContent = it.state; } }

async function uploadAll() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return toast("Signed out. Sign in again.");
  for (const it of S.queue.filter(x => x.state === "ready" || (x.state.startsWith("failed") && !x.state.startsWith("failed to split")))) {
    if (!it.title.trim()) { setQ(it, { state: "failed: needs a title" }); continue; }
    const safe = it.file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");
    const path = `videos/${it.point || "unsorted"}/${Date.now()}-${safe}`;
    try {
      setQ(it, { state: "uploading…" });
      await tusUpload(it.file, path, session.access_token, pct => setQ(it, { pct }));
      const p = S.points.find(x => x.id === it.point);
      const row = { project_id: S.P, title: it.title.trim(), storage_path: path, mime: mimeOf(it.file), size_bytes: it.file.size, duration_s: it.duration, map_point_id: it.point || null, region: p?.region || null, time_slot: it.slot, weather: it.weather, tags: it.tags.split(",").map(t => t.trim()).filter(Boolean) };
      const { data, error } = await sb.from("city_ed_videos").insert(row).select().single();
      if (error) { await sb.storage.from(C.bucket).remove([path]); throw error; }
      S.videos.unshift(data);
      setQ(it, { state: "done", pct: 100 });
    } catch (e) { setQ(it, { state: /413|Maximum size/i.test(String(e.message || e)) ? "failed: file is bigger than the project upload limit (raise it in Supabase → Storage settings)" : "failed: " + (e.message || e) }); }
  }
  renderVideos();
}
function tusUpload(file, objectName, token, onPct) {
  return new Promise((resolve, reject) => {
    const up = new tus.Upload(file, {
      endpoint: `${C.supabaseUrl}/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { authorization: `Bearer ${token}`, apikey: C.supabaseKey, "x-upsert": "false" },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: 6 * 1024 * 1024,
      metadata: { bucketName: C.bucket, objectName, contentType: mimeOf(file), cacheControl: "3600" },
      onError: reject,
      onProgress: (a, b) => onPct(Math.round(a / b * 100)),
      onSuccess: resolve
    });
    up.findPreviousUploads().then(prev => { if (prev.length) up.resumeFromPreviousUpload(prev[0]); up.start(); });
  });
}

function fillVideoFilters() {
  const regions = [...new Set(S.points.map(p => p.region))];
  $("vRegion").innerHTML = `<option value="">All regions</option>` + regions.map(r => `<option>${esc(r)}</option>`).join("");
  $("vPoint").innerHTML = pointOpts("", "All map points");
  $("vSlot").innerHTML = `<option value="">Any time of day</option>` + opts(SLOTS.slice(1));
}
function renderVideos() {
  if (!$("vRegion").options.length || $("vRegion").options.length < 2) fillVideoFilters();
  const q = $("vSearch").value.toLowerCase(), r = $("vRegion").value, pt = $("vPoint").value, sl = $("vSlot").value, kd = $("vKind").value;
  const list = S.videos.filter(v => (!q || v.title.toLowerCase().includes(q) || v.tags.some(t => t.toLowerCase().includes(q)))
    && (!r || v.region === r) && (!pt || v.map_point_id === pt) && (!sl || v.time_slot === sl) && (!kd || (kd === "audio") === isAudio(v.mime)));
  $("vGrid").innerHTML = list.length ? list.map(v => `
    <div class="card" data-v="${v.id}">
      <div class="poster" data-play>${isAudio(v.mime) ? "♪ Listen" : "▶ Preview"}</div>
      <div class="body">
        <b>${esc(v.title)}</b>
        <small>${esc(pointName(v.map_point_id))}</small><br>
        <span class="chip t">${esc(label(SLOTS, v.time_slot))}</span><span class="chip">${esc(label(WEATHER, v.weather))}</span><span class="chip">${fmtDur(v.duration_s)}</span>
        ${v.tags.map(t => `<span class="chip p">${esc(t)}</span>`).join("")}
        <div class="row" style="margin-top:8px"><button class="small" data-edit>Edit</button><button class="small" data-cut>Cut / merge</button>${canEdit() ? `<button class="small danger" data-del>Delete</button>` : ""}</div>
      </div>
    </div>`).join("") : `<div class="empty">No videos yet${q || r || pt || sl ? " match these filters" : ". Drop some in above"}.</div>`;
}
["vSearch", "vRegion", "vPoint", "vSlot", "vKind"].forEach(id => $(id).addEventListener("input", renderVideos));
$("vGrid").addEventListener("click", async e => {
  const card = e.target.closest("[data-v]"); if (!card) return;
  const v = videoById(card.dataset.v);
  if (e.target.closest("[data-play]")) previewVideo(v);
  if (e.target.dataset.edit != null) editVideo(v);
  if (e.target.dataset.cut != null) { tab("studio"); studio.addVideo(v.id); }
  if (e.target.dataset.del != null) {
    const used = await sb.from("city_ed_steps").select("sequence_id", { count: "exact", head: true }).eq("video_id", v.id);
    if (!confirm(`Delete "${v.title}"?${used.count ? ` It's used in ${used.count} sequence step(s); those steps will be left empty.` : ""}`)) return;
    const { error } = await sb.from("city_ed_videos").delete().eq("id", v.id);
    if (error) return fail(error);
    await sb.storage.from(C.bucket).remove([v.storage_path]);
    S.videos = S.videos.filter(x => x.id !== v.id); renderVideos(); toast("Deleted");
  }
});
async function previewVideo(v) {
  const aud = isAudio(v.mime);
  modal(`<div class="row between"><h3>${esc(v.title)}</h3><button class="small ghost" data-close>Close</button></div>${aud ? `<audio controls autoplay style="width:100%;margin-top:12px"></audio>` : `<div class="stage"><video controls playsinline autoplay></video></div>`}`);
  try { $("sheet").querySelector(aud ? "audio" : "video").src = await signed(v.storage_path); } catch (e) { fail(e); }
}
function editVideo(v) {
  const ro = canEdit() ? "" : " disabled";
  modal(`<div class="row between"><h3>Edit video</h3><button class="small ghost" data-close>Close</button></div>
    <div class="fields">
      <label>Title<input id="evTitle" value="${esc(v.title)}"${ro}></label>
      <label>Map point<select id="evPoint"${ro}>${pointOpts(v.map_point_id)}</select></label>
      <label class="f-slot">Time of day shown<select id="evSlot"${ro}>${opts(SLOTS, v.time_slot)}</select></label>
      <label class="f-weather">Weather shown<select id="evWeather"${ro}>${opts(WEATHER, v.weather)}</select></label>
      <label>Tags<input id="evTags" value="${esc(v.tags.join(", "))}"${ro}></label>
    </div>
    <label>Notes<textarea id="evNotes"${ro}>${esc(v.notes || "")}</textarea></label>
    <p class="hint"><code>${esc(v.storage_path)}</code> · ${fmtSize(v.size_bytes)} · ${fmtDur(v.duration_s)}</p>
    ${canEdit() ? `<div class="bar"><button class="primary" id="evSave">Save</button></div>` : ""}`);
  $("evSave")?.addEventListener("click", async () => {
    const p = S.points.find(x => x.id === $("evPoint").value);
    const patch = { title: $("evTitle").value.trim(), map_point_id: p?.id || null, region: p?.region || null, time_slot: $("evSlot").value, weather: $("evWeather").value, tags: $("evTags").value.split(",").map(t => t.trim()).filter(Boolean), notes: $("evNotes").value || null };
    if (!patch.title) return toast("Title is required");
    const { data, error } = await sb.from("city_ed_videos").update(patch).eq("id", v.id).select().single();
    if (error) return fail(error);
    Object.assign(v, data); closeModal(); renderVideos(); toast("Saved");
  });
}

/* =================== SEQUENCES =================== */
$("seqSearch").addEventListener("input", renderSeqList);
$("newSeq").addEventListener("click", () => {
  if (!canEdit()) return toast("Your account can view but not edit.");
  if (S.dirty && !confirmLeave()) return;
  S.cur = { id: null, name: "New sequence", description: "", trigger_event: "arrive", map_point_id: "", time_slot: "any", weather: "any", priority: 0, once_per_player: false, is_active: false };
  S.steps = []; S.dirty = true; seqHistory.clear(); renderSeqList(); renderSeqEditor();
});
function renderSeqList() {
  const q = $("seqSearch").value.toLowerCase();
  const list = S.seqs.filter(s => !q || s.name.toLowerCase().includes(q) || pointName(s.map_point_id).toLowerCase().includes(q));
  $("seqList").innerHTML = list.map(s => `<div class="item${S.cur?.id === s.id ? " on" : ""}" data-s="${s.id}">
    <b><span class="dot${s.is_active ? " live" : ""}"></span>${esc(s.name)}</b>
    <small>${esc(label(TRIGGERS, s.trigger_event))} ${esc(pointName(s.map_point_id))} · ${esc(label(SLOTS, s.time_slot).split(" ")[0])}</small></div>`).join("") || `<p class="hint">No sequences yet.</p>`;
}
$("seqList").addEventListener("click", async e => {
  const it = e.target.closest("[data-s]"); if (!it) return;
  if (S.dirty && !confirmLeave()) return;
  const s = S.seqs.find(x => x.id === it.dataset.s);
  const { data, error } = await sb.from("city_ed_steps").select("*").eq("sequence_id", s.id).order("position");
  if (error) return fail(error);
  S.cur = { ...s, map_point_id: s.map_point_id || "" }; S.steps = data.map(st => ({ ...st })); S.dirty = false; seqHistory.clear();
  renderSeqList(); renderSeqEditor();
});

function videoOpts(sel, pointId) {
  const vids = onlyVideos(), near = vids.filter(v => pointId && v.map_point_id === pointId), rest = vids.filter(v => !near.includes(v));
  const o = v => `<option value="${v.id}"${v.id === sel ? " selected" : ""}>${esc(v.title)} · ${esc(label(SLOTS, v.time_slot).split(" ")[0])}</option>`;
  return `<option value="">Pick a video…</option>` + (near.length ? `<optgroup label="At this map point">${near.map(o).join("")}</optgroup>` : "") + (rest.length ? `<optgroup label="All other videos">${rest.map(o).join("")}</optgroup>` : "");
}
function stepLabel(id) { const i = S.steps.findIndex(s => s.id === id); return i < 0 ? "" : `Step ${i + 1}`; }

function renderSeqEditor() {
  const s = S.cur, ro = canEdit() ? "" : " disabled";
  if (!s) { $("seqEditor").innerHTML = `<div class="empty">Pick a sequence on the left, or make a new one.</div>`; return; }
  $("seqEditor").innerHTML = `
    <div class="row between"><h2>${esc(s.name)}</h2><div class="row">${canEdit() ? `<button id="seqUndo" title="Ctrl+Z">↶ Undo</button><button id="seqRedo" title="Ctrl+Shift+Z">Redo ↷</button>` : ""}<span class="chip ${s.is_active ? "t" : "a"}">${s.is_active ? "Live in game" : "Draft"}</span></div></div>
    <div class="fields">
      <label>Name<input data-f="name" value="${esc(s.name)}"${ro}></label>
      <label>When a player…<select data-f="trigger_event"${ro}>${opts(TRIGGERS, s.trigger_event)}</select></label>
      <label>Map point (variable X)<select data-f="map_point_id"${ro}>${pointOpts(s.map_point_id, "Pick a map point…")}</select></label>
      <label class="f-slot">Only during<select data-f="time_slot"${ro}>${opts(SLOTS, s.time_slot)}</select></label>
      <label class="f-weather">Only in<select data-f="weather"${ro}>${opts(WEATHER, s.weather)}</select></label>
      <label>Priority (higher wins)<input type="number" data-f="priority" value="${+s.priority || 0}"${ro}></label>
    </div>
    <div class="row">
      <label class="row" style="color:var(--ink)"><input type="checkbox" data-f="once_per_player" style="width:auto;min-height:0"${s.once_per_player ? " checked" : ""}${ro}> Play once per player</label>
      <label class="row" style="color:var(--ink)"><input type="checkbox" data-f="is_active" style="width:auto;min-height:0"${s.is_active ? " checked" : ""}${ro}> Live in game</label>
    </div>
    <label style="margin-top:10px">Notes for the team<textarea data-f="description"${ro}>${esc(s.description || "")}</textarea></label>
    <div class="cue">When a player <b>${esc(label(TRIGGERS, s.trigger_event))}</b> <b>${esc(pointName(s.map_point_id))}</b>${s.map_point_id ? ` (${esc(S.points.find(p => p.id === s.map_point_id)?.region || "")})` : ""}
      during <b>${esc(label(SLOTS, s.time_slot))}</b> in <b>${esc(label(WEATHER, s.weather))}</b>, play these ${S.steps.length} step(s) in order.</div>
    <div class="steps" id="steps">${S.steps.map(renderStep).join("") || `<p class="hint">No steps yet. Add a video or a dialogue below.</p>`}</div>
    ${canEdit() ? `<div class="row"><button data-add="video">+ Video</button><button data-add="dialogue">+ Dialogue</button><button data-add="live_call">+ Live call</button><button data-add="sound">+ Sound</button></div>` : ""}
    <div class="bar">
      ${s.id && canEdit() ? `<button class="danger" id="seqDel">Delete sequence</button>` : ""}
      <button id="seqPrev"${S.steps.length ? "" : " disabled"}>Preview</button>
      ${canEdit() ? `<button class="primary" id="seqSave">${S.dirty ? "Save changes" : "Saved"}</button>` : ""}
    </div>`;
  syncSeqHistory();
}
function renderStep(st, i) {
  const n = S.steps.length, ro = canEdit() ? "" : " disabled";
  const ctrl = canEdit() ? `<div class="row"><button class="small" data-mv="-1"${i === 0 ? " disabled" : ""} aria-label="Move up">↑</button><button class="small" data-mv="1"${i === n - 1 ? " disabled" : ""} aria-label="Move down">↓</button><button class="small danger" data-rmstep aria-label="Remove step">✕</button></div>` : "";
  if (st.step_type === "sound") {
    const so = st.sound || {}, list = onlyAudio();
    return `<div class="step snd" data-st="${st.id}"><div class="num">${i + 1}${ctrl}</div><div>
      <span class="chip a">Sound</span>
      <div class="fields">
        <label style="grid-column:1/-1">Audio *<select data-snd="audio_id"${ro}><option value="">Pick an audio file…</option>${list.map(a => `<option value="${a.id}"${a.id === so.audio_id ? " selected" : ""}>${esc(a.title)} · ${fmtDur(a.duration_s)}</option>`).join("")}</select></label>
        <label>Volume (%)<input type="number" min="0" max="100" data-snd="volume" value="${so.volume ?? 100}"${ro}></label>
        <label class="row" style="color:var(--ink)"><input type="checkbox" data-snd="loop" style="width:auto;min-height:0"${so.loop ? " checked" : ""}${ro}> Loop</label>
        <label class="row" style="color:var(--ink)"><input type="checkbox" data-snd="wait" style="width:auto;min-height:0"${so.wait ? " checked" : ""}${ro}> Wait until it ends before the next step</label>
      </div>
      <p class="hint" style="margin:0">Without "wait", the sound keeps playing under the next steps (music, ambience).${list.length ? "" : " Upload audio on the Media tab first."}</p>
    </div></div>`;
  }
  if (st.step_type === "live_call") {
    const c = st.call || {}, vs = (k, lab, req) => `<label>${lab}${req ? " *" : ""}<select data-call="${k}"${ro}>${videoOpts(c[k], S.cur.map_point_id)}</select></label>`;
    return `<div class="step call" data-st="${st.id}"><div class="num">${i + 1}${ctrl}</div><div>
      <span class="chip p">Live call</span>
      <p class="hint" style="margin:6px 0 0">Calls a real player's CityS3xCode through Camel Toe.LIVE. While they talk, the talking loops play in time with their voice; when they're quiet, the idle loop plays.</p>
      <div class="fields">
        <label>CityS3xCode to call *<input data-call="code" value="${esc(c.code || "")}" placeholder="Kirstein's CityS3xCode"${ro}></label>
        <label>Ring for (seconds)<input type="number" min="5" max="120" data-call="ring_seconds" value="${+c.ring_seconds || 30}"${ro}></label>
        ${vs("idle_video_id", "Idle / listening loop", false)}
        ${vs("talk_video_id", "Talking loop (calm)", true)}
        ${vs("talk_loud_video_id", "Talking loop (animated)", false)}
        ${vs("hangup_video_id", "Hang-up clip", false)}
        <label>If nobody answers<select data-call="no_answer"${ro}><option value="">Go to the next step</option>${S.steps.filter(x => x.id !== st.id).map(x => `<option value="${x.id}"${x.id === c.no_answer ? " selected" : ""}>Go to ${esc(stepLabel(x.id))}</option>`).join("")}<option value="end"${c.no_answer === "end" ? " selected" : ""}>End sequence</option></select></label>
      </div>
    </div></div>`;
  }
  if (st.step_type === "video") {
    return `<div class="step vid" data-st="${st.id}"><div class="num">${i + 1}${ctrl}</div><div>
      <div class="row between"><span class="chip t">Video</span><span class="row"><label class="row" style="color:var(--ink)"><input type="checkbox" data-k="loop" style="width:auto;min-height:0"${st.loop ? " checked" : ""}${ro}> Loop until tapped</label></span></div>
      <div class="sub"><select data-k="video_id"${ro}>${videoOpts(st.video_id, S.cur.map_point_id)}</select></div>
      <div class="sub"><small class="hint">Dialogue points: lines that appear at a time in this video.</small>
        ${(st.markers || []).map((m, j) => `<div class="row" data-m="${j}"><input type="number" step="0.1" min="0" data-mk="at" value="${esc(m.at)}" placeholder="sec" style="max-width:90px"${ro}><input data-mk="speaker" value="${esc(m.speaker)}" placeholder="Speaker" style="max-width:160px"${ro}><input data-mk="text" value="${esc(m.text)}" placeholder="Line"${ro}>${canEdit() ? `<button class="small danger" data-rmm>✕</button>` : ""}</div>`).join("")}
        ${canEdit() ? `<div><button class="small" data-addm>+ Dialogue point</button></div>` : ""}</div>
    </div></div>`;
  }
  return `<div class="step dlg" data-st="${st.id}"><div class="num">${i + 1}${ctrl}</div><div>
    <span class="chip a">Dialogue</span>
    <div class="sub"><div class="row"><input data-k="speaker" value="${esc(st.speaker)}" placeholder="Speaker" style="max-width:200px"${ro}></div>
      <textarea data-k="line" placeholder="What they say"${ro}>${esc(st.line)}</textarea></div>
    <div class="sub"><small class="hint">Choices (leave empty to continue on tap). Each choice can jump to a step.</small>
      ${(st.choices || []).map((c, j) => `<div class="row" data-c="${j}"><input data-ck="label" value="${esc(c.label)}" placeholder="Choice text"${ro}><select data-ck="goto"${ro}><option value="">Next step</option>${S.steps.filter(x => x.id !== st.id).map(x => `<option value="${x.id}"${x.id === c.goto ? " selected" : ""}>Go to ${esc(stepLabel(x.id))}</option>`).join("")}<option value="end"${c.goto === "end" ? " selected" : ""}>End sequence</option></select>${canEdit() ? `<button class="small danger" data-rmc>✕</button>` : ""}</div>`).join("")}
      ${canEdit() ? `<div><button class="small" data-addc>+ Choice</button></div>` : ""}</div>
  </div></div>`;
}
function dirty() { S.dirty = true; const b = $("seqSave"); if (b) b.textContent = "Save changes"; }
const SEQ_FIELDS = ["name", "description", "trigger_event", "map_point_id", "time_slot", "weather", "priority", "once_per_player", "is_active"];
const seqHistory = window.makeHistory({
  read: () => ({ cur: Object.fromEntries(SEQ_FIELDS.map(k => [k, S.cur?.[k]])), steps: S.steps }),
  write: snap => { Object.assign(S.cur, snap.cur); S.steps = snap.steps; S.dirty = true; renderSeqList(); renderSeqEditor(); },
  onChange: () => syncSeqHistory()
});
function syncSeqHistory() {
  const u = $("seqUndo"), r = $("seqRedo"); if (!u || !r) return;
  u.disabled = !seqHistory.undos; r.disabled = !seqHistory.redos;
  u.textContent = `↶ Undo${seqHistory.undos ? ` (${seqHistory.undos})` : ""}`;
  r.textContent = `Redo ↷${seqHistory.redos ? ` (${seqHistory.redos})` : ""}`;
}
const fieldKey = t => [t.dataset.f, t.dataset.k, t.dataset.call, t.dataset.snd, t.dataset.mk, t.dataset.ck, t.closest("[data-st]")?.dataset.st, t.closest("[data-m]")?.dataset.m, t.closest("[data-c]")?.dataset.c].join("|");

$("seqEditor").addEventListener("input", e => {
  const t = e.target, f = t.dataset.f;
  if (f || t.closest("[data-st]")) seqHistory.record(t.type === "checkbox" || t.tagName === "SELECT" ? null : fieldKey(t));
  if (f) { S.cur[f] = t.type === "checkbox" ? t.checked : t.type === "number" ? +t.value : t.value; dirty(); if (t.tagName === "SELECT" || t.type === "checkbox") { renderSeqEditor(); } return; }
  const stEl = t.closest("[data-st]"); if (!stEl) return;
  const st = S.steps.find(x => x.id === stEl.dataset.st);
  if (t.dataset.snd) st.sound = { ...(st.sound || {}), [t.dataset.snd]: t.type === "checkbox" ? t.checked : t.dataset.snd === "volume" ? Math.max(0, Math.min(100, +t.value || 0)) : (t.value || null) };
  if (t.dataset.call) st.call = { ...(st.call || {}), [t.dataset.call]: t.dataset.call === "ring_seconds" ? +t.value : (t.value || null) };
  if (t.dataset.k) st[t.dataset.k] = t.type === "checkbox" ? t.checked : t.value || null;
  if (t.dataset.mk) { const m = st.markers[+t.closest("[data-m]").dataset.m]; m[t.dataset.mk] = t.dataset.mk === "at" ? +t.value : t.value; }
  if (t.dataset.ck) { const c = st.choices[+t.closest("[data-c]").dataset.c]; c[t.dataset.ck] = t.value || null; }
  dirty();
});
$("seqEditor").addEventListener("click", async e => {
  const t = e.target;
  if (t.id === "seqUndo") return seqHistory.undo();
  if (t.id === "seqRedo") return seqHistory.redo();
  if (t.dataset.add === "sound") { seqHistory.record(); S.steps.push({ id: uid(), step_type: "sound", sound: { audio_id: null, loop: false, volume: 100, wait: false }, choices: [], markers: [], wait_for: "none" }); dirty(); renderSeqEditor(); return; }
  if (t.dataset.add === "live_call") { seqHistory.record(); S.steps.push({ id: uid(), step_type: "live_call", call: { code: "", ring_seconds: 30, idle_video_id: null, talk_video_id: null, talk_loud_video_id: null, hangup_video_id: null, no_answer: null }, choices: [], markers: [], wait_for: "call_end" }); dirty(); renderSeqEditor(); return; }
  if (t.dataset.add) { seqHistory.record(); S.steps.push(t.dataset.add === "video" ? { id: uid(), step_type: "video", video_id: null, loop: false, markers: [], choices: [], wait_for: "end" } : { id: uid(), step_type: "dialogue", speaker: "", line: "", choices: [], markers: [], wait_for: "tap" }); dirty(); renderSeqEditor(); return; }
  if (t.id === "seqSave") return saveSeq();
  if (t.id === "seqDel") return delSeq();
  if (t.id === "seqPrev") return playSeq();
  const stEl = t.closest("[data-st]"); if (!stEl) return;
  const i = S.steps.findIndex(x => x.id === stEl.dataset.st), st = S.steps[i];
  if (["mv", "rmstep", "addm", "rmm", "addc", "rmc"].every(k => t.dataset[k] == null)) return;
  seqHistory.record();
  if (t.dataset.mv) { const j = i + +t.dataset.mv; [S.steps[i], S.steps[j]] = [S.steps[j], S.steps[i]]; }
  else if (t.dataset.rmstep != null) { S.steps.splice(i, 1); S.steps.forEach(x => (x.choices || []).forEach(c => { if (c.goto === st.id) c.goto = null; })); }
  else if (t.dataset.addm != null) st.markers = [...(st.markers || []), { at: 0, speaker: "", text: "" }];
  else if (t.dataset.rmm != null) st.markers.splice(+t.closest("[data-m]").dataset.m, 1);
  else if (t.dataset.addc != null) st.choices = [...(st.choices || []), { label: "", goto: null }];
  else if (t.dataset.rmc != null) st.choices.splice(+t.closest("[data-c]").dataset.c, 1);
  dirty(); renderSeqEditor();
});

async function saveSeq() {
  const s = S.cur;
  if (!s.name.trim()) return toast("Give the sequence a name");
  if (s.is_active && !s.map_point_id && s.trigger_event !== "manual") return toast("Pick a map point before making it live");
  if (S.steps.some(st => st.step_type === "video" && !st.video_id)) return toast("Every video step needs a video");
  if (S.steps.some(st => st.step_type === "sound" && !st.sound?.audio_id)) return toast("Every sound step needs an audio file");
  if (S.steps.some(st => st.step_type === "live_call" && (!st.call?.code || !st.call?.talk_video_id))) return toast("Live call steps need a CityS3xCode and a talking loop");
  const p = S.points.find(x => x.id === s.map_point_id);
  const row = { project_id: S.P, name: s.name.trim(), description: s.description || null, trigger_event: s.trigger_event, map_point_id: s.map_point_id || null, region: p?.region || null, time_slot: s.time_slot, weather: s.weather, priority: +s.priority || 0, once_per_player: !!s.once_per_player, is_active: !!s.is_active };
  const btn = $("seqSave"); btn.disabled = true; btn.textContent = "Saving…";
  try {
    let saved;
    if (s.id) { const r = await sb.from("city_ed_sequences").update(row).eq("id", s.id).select().single(); if (r.error) throw r.error; saved = r.data; }
    else { const r = await sb.from("city_ed_sequences").insert(row).select().single(); if (r.error) throw r.error; saved = r.data; }
    const keep = S.steps.map(x => x.id);
    let del = sb.from("city_ed_steps").delete().eq("sequence_id", saved.id);
    if (keep.length) del = del.not("id", "in", `(${keep.join(",")})`);
    const d = await del; if (d.error) throw d.error;
    if (S.steps.length) {
      // Two passes avoid position clashes when steps are reordered.
      const tmp = S.steps.map((st, i) => stepRow(st, saved.id, 10000 + i));
      let r = await sb.from("city_ed_steps").upsert(tmp); if (r.error) throw r.error;
      r = await sb.from("city_ed_steps").upsert(S.steps.map((st, i) => stepRow(st, saved.id, i + 1))); if (r.error) throw r.error;
    }
    S.cur = { ...saved, map_point_id: saved.map_point_id || "" };
    const idx = S.seqs.findIndex(x => x.id === saved.id); if (idx >= 0) S.seqs[idx] = saved; else S.seqs.unshift(saved);
    S.dirty = false; renderSeqList(); renderSeqEditor(); toast("Saved");
  } catch (e) { fail(e); btn.disabled = false; btn.textContent = "Save changes"; }
}
function stepRow(st, seqId, position) {
  if (st.step_type === "sound") {
    const so = st.sound || {};
    return { id: st.id, sequence_id: seqId, position, step_type: "sound", video_id: null, loop: false, speaker: null, line: null, choices: [], markers: [], call: {}, wait_for: so.wait ? "end" : "none",
      sound: { audio_id: so.audio_id || null, loop: !!so.loop, volume: so.volume ?? 100, wait: !!so.wait } };
  }
  if (st.step_type === "live_call") {
    const c = st.call || {};
    return { id: st.id, sequence_id: seqId, position, step_type: "live_call", video_id: null, loop: false, speaker: null, line: null, choices: [], markers: [], wait_for: "call_end",
      call: { code: String(c.code || "").trim(), ring_seconds: Math.min(120, Math.max(5, +c.ring_seconds || 30)), idle_video_id: c.idle_video_id || null, talk_video_id: c.talk_video_id || null, talk_loud_video_id: c.talk_loud_video_id || null, hangup_video_id: c.hangup_video_id || null, no_answer: c.no_answer || null } };
  }
  const dlg = st.step_type === "dialogue";
  const choices = (st.choices || []).filter(c => c.label && c.label.trim()).map(c => ({ label: c.label.trim(), goto: c.goto || null }));
  return { id: st.id, sequence_id: seqId, position, step_type: st.step_type,
    video_id: dlg ? null : st.video_id, loop: dlg ? false : !!st.loop,
    speaker: dlg ? (st.speaker || null) : null, line: dlg ? (st.line || null) : null,
    choices: dlg ? choices : [], markers: dlg ? [] : (st.markers || []).filter(m => m.text).map(m => ({ at: +m.at || 0, speaker: m.speaker || "", text: m.text })).sort((a, b) => a.at - b.at),
    wait_for: dlg ? (choices.length ? "choice" : "tap") : (st.loop ? "tap" : "end") };
}
async function delSeq() {
  if (!confirm(`Delete the sequence "${S.cur.name}"? Its steps go with it. The videos stay in the library.`)) return;
  const { error } = await sb.from("city_ed_sequences").delete().eq("id", S.cur.id);
  if (error) return fail(error);
  S.seqs = S.seqs.filter(x => x.id !== S.cur.id); S.cur = null; S.steps = []; S.dirty = false; seqHistory.clear(); renderSeqList(); renderSeqEditor(); toast("Deleted");
}

/* ---------- Sequence preview: plays steps in order like the game will ---------- */
async function playSeq() {
  const steps = S.steps;
  modal(`<div class="row between"><h3>Preview · ${esc(S.cur.name)}</h3><button class="small ghost" data-close>Close</button></div>
    <div class="stage" id="stage"><video playsinline></video><div class="sub-line" id="subl"></div></div>
    <p class="hint" id="pstat"></p>`);
  const vid = $("sheet").querySelector("video"), stage = $("stage");
  let i = 0;
  const go = async idx => {
    stage.querySelector(".dialog")?.remove(); $("subl").textContent = ""; vid.onended = null; vid.ontimeupdate = null; vid.onclick = null;
    if (idx == null || idx < 0 || idx >= steps.length) { $("pstat").textContent = "End of sequence."; vid.pause(); return; }
    i = idx; const st = steps[i]; $("pstat").textContent = `Step ${i + 1} of ${steps.length}`;
    if (st.step_type === "sound") {
      const so = st.sound || {}, a = videoById(so.audio_id);
      if (!a) return go(i + 1);
      const el = document.createElement("audio"); el.hidden = true; $("sheet").appendChild(el);
      el.src = await signed(a.storage_path); el.loop = !!so.loop; el.volume = (so.volume ?? 100) / 100; el.play().catch(() => {});
      $("pstat").textContent += ` · ♪ ${a.title}`;
      if (so.wait && !so.loop) el.onended = () => go(i + 1); else go(i + 1);
      return;
    }
    if (st.step_type === "live_call") {
      const c = st.call || {}, idle = videoById(c.idle_video_id), talk = videoById(c.talk_video_id), bye = videoById(c.hangup_video_id);
      const loop = async v => { if (!v) return; vid.src = await signed(v.storage_path); vid.loop = true; vid.play().catch(() => {}); };
      await loop(idle || talk);
      $("pstat").textContent += ` · calling ${c.code || "?"} (simulated)`;
      const box = document.createElement("div"); box.className = "dialog";
      box.innerHTML = `<b>Live call · ${esc(c.code || "")}</b><div>In the game this rings their real CityS3xCode for ${+c.ring_seconds || 30}s. Simulate:</div><div class="row"><button class="small primary" data-a="yes">She answers</button><button class="small" data-a="no">No answer</button></div>`;
      box.addEventListener("click", async ev => {
        const a = ev.target.closest("[data-a]")?.dataset.a; if (!a) return;
        if (a === "no") { const g = c.no_answer; return go(g === "end" ? -1 : g ? steps.findIndex(x => x.id === g) : i + 1); }
        if (a === "yes") { box.innerHTML = `<b>Connected</b><div>Talking loop plays while she speaks, idle when quiet.</div><div class="row"><button class="small" data-a="quiet">She's quiet</button><button class="small" data-a="talk">She talks</button><button class="small" data-a="loud">She's animated</button><button class="small primary" data-a="bye">Hang up</button></div>`; return loop(talk); }
        if (a === "talk") return loop(talk);
        if (a === "loud") return loop(videoById(c.talk_loud_video_id) || talk);
        if (a === "quiet") return loop(idle || talk);
        if (a === "bye") { box.remove(); if (bye) { vid.src = await signed(bye.storage_path); vid.loop = false; vid.play().catch(() => {}); vid.onended = () => go(i + 1); } else go(i + 1); }
      });
      stage.appendChild(box); return;
    }
    if (st.step_type === "video") {
      const v = videoById(st.video_id); if (!v) { $("pstat").textContent += " · no video picked, skipping"; return go(i + 1); }
      vid.src = await signed(v.storage_path); vid.loop = !!st.loop; vid.play().catch(() => {});
      const marks = (st.markers || []).filter(m => m.text);
      vid.ontimeupdate = () => { const m = [...marks].reverse().find(m => vid.currentTime >= (+m.at || 0)); $("subl").innerHTML = m ? `${m.speaker ? `<b>${esc(m.speaker)}:</b> ` : ""}${esc(m.text)}` : ""; };
      if (st.loop) { $("pstat").textContent += " · looping, tap the video to continue"; vid.onclick = () => go(i + 1); }
      else vid.onended = () => go(i + 1);
    } else {
      const box = document.createElement("div"); box.className = "dialog";
      const choices = (st.choices || []).filter(c => c.label);
      box.innerHTML = `<b>${esc(st.speaker || "")}</b><div>${esc(st.line || "")}</div><div class="row">${choices.length ? choices.map((c, j) => `<button class="small" data-j="${j}">${esc(c.label)}</button>`).join("") : `<button class="small primary" data-j="-1">Continue</button>`}</div>`;
      box.addEventListener("click", ev => { const b = ev.target.closest("[data-j]"); if (!b) return; const j = +b.dataset.j; if (j < 0) return go(i + 1); const g = choices[j].goto; go(g === "end" ? -1 : g ? steps.findIndex(x => x.id === g) : i + 1); });
      stage.appendChild(box);
    }
  };
  go(0).catch(fail);
}

/* =================== MAP POINTS =================== */
$("newPoint").addEventListener("click", () => editPoint(null));
function renderPoints() {
  $("newPoint").hidden = !canEdit();
  const regions = [...new Set(S.points.map(p => p.region))];
  const vc = id => S.videos.filter(v => v.map_point_id === id).length, sc = id => S.seqs.filter(s => s.map_point_id === id).length;
  $("pointList").innerHTML = regions.map(r => `<div class="region"><h3>${esc(r)}</h3><div class="scroll"><table>
    <thead><tr><th>Name</th><th>ID (variable)</th><th>Kind</th><th>Videos</th><th>Sequences</th><th></th></tr></thead><tbody>
    ${S.points.filter(p => p.region === r).map(p => `<tr><td>${p.parent_id ? "↳ " : ""}${esc(p.name)}</td><td><code>${esc(p.id)}</code></td><td>${esc(p.kind)}</td><td>${vc(p.id)}</td><td>${sc(p.id)}</td><td>${canEdit() ? `<button class="small" data-pe="${esc(p.id)}">Edit</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div></div>`).join("");
}
$("pointList").addEventListener("click", e => { const id = e.target.dataset.pe; if (id) editPoint(S.points.find(p => p.id === id)); });
function editPoint(p) {
  const isNew = !p; p = p || { id: "", name: "", region: "", parent_id: "", kind: "location", sort_order: 0, notes: "" };
  const regions = [...new Set(S.points.map(x => x.region))];
  modal(`<div class="row between"><h3>${isNew ? "Add" : "Edit"} map point</h3><button class="small ghost" data-close>Close</button></div>
    <div class="fields">
      <label>Name<input id="pName" value="${esc(p.name)}"></label>
      <label>ID (lowercase, used by the game)<input id="pId" value="${esc(p.id)}" ${isNew ? "" : "disabled"} placeholder="sx-03.lobby"></label>
      <label>Region<input id="pRegion" list="regList" value="${esc(p.region)}"><datalist id="regList">${regions.map(r => `<option value="${esc(r)}">`).join("")}</datalist></label>
      <label>Inside<select id="pParent">${pointOpts(p.parent_id || "", "Nothing (top level)")}</select></label>
      <label>Kind<select id="pKind">${opts(KINDS.map(k => [k, k]), p.kind)}</select></label>
      <label>Sort order<input id="pSort" type="number" value="${+p.sort_order || 0}"></label>
    </div>
    <label>Notes<textarea id="pNotes">${esc(p.notes || "")}</textarea></label>
    <p class="err" id="pErr"></p>
    <div class="bar">${!isNew ? `<button class="danger" id="pDel">Delete</button>` : ""}<button class="primary" id="pSave">Save</button></div>`);
  $("pName").addEventListener("input", () => { if (isNew && !$("pId")._touched) $("pId").value = $("pName").value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60); });
  $("pId").addEventListener("input", () => $("pId")._touched = true);
  $("pSave").addEventListener("click", async () => {
    const row = { project_id: S.P, name: $("pName").value.trim(), region: $("pRegion").value.trim(), parent_id: $("pParent").value || null, kind: $("pKind").value, sort_order: +$("pSort").value || 0, notes: $("pNotes").value || null };
    if (!row.name || !row.region) return $("pErr").textContent = "Name and region are required.";
    let r;
    if (isNew) { row.id = $("pId").value.trim(); if (S.P !== "sexxtopia-city" && row.id && !row.id.startsWith(S.P + ".")) row.id = S.P + "." + row.id; if (!/^[a-z0-9][a-z0-9._-]{1,80}$/.test(row.id)) return $("pErr").textContent = "ID: lowercase letters, numbers, dots and dashes."; r = await sb.from("city_ed_map_points").insert(row).select().single(); }
    else r = await sb.from("city_ed_map_points").update(row).eq("id", p.id).select().single();
    if (r.error) return $("pErr").textContent = r.error.message;
    if (isNew) S.points.push(r.data); else Object.assign(S.points.find(x => x.id === p.id), r.data);
    S.points.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    closeModal(); renderPoints(); fillVideoFilters(); toast("Saved");
  });
  $("pDel")?.addEventListener("click", async () => {
    if (!confirm(`Delete map point "${p.name}"? Videos and sequences using it will be left without a map point.`)) return;
    const { error } = await sb.from("city_ed_map_points").delete().eq("id", p.id);
    if (error) return $("pErr").textContent = error.message;
    S.points = S.points.filter(x => x.id !== p.id);
    S.videos.forEach(v => { if (v.map_point_id === p.id) v.map_point_id = null; }); S.seqs.forEach(s => { if (s.map_point_id === p.id) s.map_point_id = null; });
    closeModal(); renderPoints(); fillVideoFilters(); toast("Deleted");
  });
}

/* =================== STAFF =================== */
async function renderStaff() {
  const { data, error } = await sb.rpc("city_ed_staff_list");
  if (error) return fail(error);
  $("staffList").innerHTML = `<table><thead><tr><th>Account</th><th>Role</th><th>Added</th><th></th></tr></thead><tbody>
    <tr><td>You (owner)</td><td>Owner</td><td></td><td></td></tr>
    ${data.map(s => `<tr><td>${esc(s.email)}</td><td>${esc(s.role)}</td><td>${esc(new Date(s.added_at).toLocaleDateString())}</td><td><button class="small danger" data-rmst="${s.user_id}">Remove</button></td></tr>`).join("")}</tbody></table>`;
}
$("staffForm").addEventListener("submit", async e => {
  e.preventDefault(); $("staffErr").textContent = "";
  const { error } = await sb.rpc("city_ed_staff_add", { p_email: $("staffEmail").value, p_role: $("staffRole").value });
  if (error) return $("staffErr").textContent = error.message;
  $("staffEmail").value = ""; renderStaff(); toast("Added");
});
$("staffList").addEventListener("click", async e => {
  const id = e.target.dataset.rmst; if (!id) return;
  if (!confirm("Remove this person from the editor?")) return;
  const { error } = await sb.rpc("city_ed_staff_remove", { p_user: id });
  if (error) return fail(error); renderStaff();
});

/* =================== GAME SCREENS =================== */
const screenAt = (key, t, w, part = 1) => S.screens.find(x => x.screen_key === key && x.time_slot === t && x.weather === w && x.part === part);
const thumbs = new Map();
async function thumbFor(row) { if (!row.mime.startsWith("image/")) return null; if (!thumbs.has(row.id)) thumbs.set(row.id, await signed(row.storage_path)); return thumbs.get(row.id); }
function renderScreens() {
  $("screenList").innerHTML = SCREENS.map(d => {
    const SL = useSlots() ? SLOTS : SLOTS.slice(0, 1), WE = useWeather() ? WEATHER : WEATHER.slice(0, 1);
    const rows = d.matrix ? SL.map(([t, tl]) => `<div class="h rh">${esc(tl.split(" ")[0])}</div>` + WE.map(([w]) => {
      const r = screenAt(d.key, t, w);
      return `<button class="cell${r ? " full" : ""}" data-scr="${d.key}" data-t="${t}" data-w="${w}" aria-label="${esc(d.name)} ${esc(tl)} ${esc(w)}">${r ? (d.kind === "image" ? `<img data-thumb="${r.id}" alt="">` : (d.kind === "audio" ? "♪ " : "▶ ") + fmtDur(r.duration_s)) : (canEdit() ? "+" : "–")}</button>`;
    }).join("")).join("") : "";
    const parts = !d.matrix ? S.screens.filter(x => x.screen_key === d.key).sort((a, b) => a.part - b.part) : [];
    const filled = S.screens.filter(x => x.screen_key === d.key).length;
    return `<div class="scard"><span class="chip ${filled ? "t" : "a"} kind">${filled ? filled + " filled" : "Empty"}</span><h3>${esc(d.name)}</h3><p class="hint">${esc(d.help)} ${d.kind === "image" ? "PNG, JPG or WebP." : d.kind === "audio" ? "WAV, MP3, OGG or M4A, under 50 MB each." : "MP4, WebM or MOV, under 50 MB each."}</p>
      ${d.matrix ? `<div class="matrix" style="grid-template-columns:110px repeat(${WE.length},minmax(0,1fr))"><div></div>${WE.map(([, wl]) => `<div class="h">${esc(wl)}</div>`).join("")}${rows}</div>`
        : `<div class="parts">${parts.map(r => `<div class="row between qitem" style="margin:0"><span><b>Part ${r.part}</b> · ${esc(r.title || "")} · ${fmtDur(r.duration_s)} · ${fmtSize(r.size_bytes)}</span><button class="small" data-scr="${d.key}" data-t="any" data-w="any" data-part="${r.part}">Open</button></div>`).join("") || `<p class="hint">Not uploaded yet.</p>`}
           ${canEdit() ? `<div><button data-scr="${d.key}" data-t="any" data-w="any" data-part="${(parts.at(-1)?.part || 0) + 1}">+ ${parts.length ? "Add next part" : "Upload"}</button></div>` : ""}</div>`}
    </div>`;
  }).join("");
  $("screenList").querySelectorAll("img[data-thumb]").forEach(async img => { const r = S.screens.find(x => x.id === img.dataset.thumb); try { img.src = await thumbFor(r); } catch {} });
}
$("screenList").addEventListener("click", e => { const b = e.target.closest("[data-scr]"); if (b) openScreen(b.dataset.scr, b.dataset.t, b.dataset.w, +(b.dataset.part || 1)); });

function imageSize(file) { return new Promise(res => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => { res([i.naturalWidth, i.naturalHeight]); URL.revokeObjectURL(u); }; i.onerror = () => { res([null, null]); URL.revokeObjectURL(u); }; i.src = u; }); }
async function openScreen(key, t, w, part) {
  const d = SCREENS.find(x => x.key === key), r = screenAt(key, t, w, part), ro = canEdit() ? "" : " disabled";
  const accept = d.kind === "image" ? "image/png,image/jpeg,image/webp" : d.kind === "audio" ? "audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/aac" : "video/mp4,video/webm,video/quicktime";
  const typeOk = m => (d.kind === "image" ? IMAGE_RE : d.kind === "audio" ? AUDIO_RE : VIDEO_RE).test(m);
  const where = d.matrix ? `${label(SLOTS, t)} · ${label(WEATHER, w)}` : `Part ${part}`;
  modal(`<div class="row between"><h3>${esc(d.name)} · ${esc(where)}</h3><button class="small ghost" data-close>Close</button></div>
    <div class="stage" id="scrStage">${r ? "" : `<div class="empty" style="padding-top:18%">Nothing here yet</div>`}</div>
    <div class="fields"><label>Title<input id="scrTitle" value="${esc(r?.title || "")}"${ro}></label></div>
    <label>AI notes for this screen (how it should play, transitions, sound, anything the builders should know)<textarea id="scrNotes"${ro}>${esc(r?.ai_notes || "")}</textarea></label>
    ${canEdit() ? `<div class="row" style="margin-top:10px"><input type="file" id="scrFile"></div><div class="prog" style="margin-top:8px"><i id="scrProg"></i></div>` : ""}
    <p class="err" id="scrErr"></p>
    ${canEdit() ? `<div class="bar">${r ? `<button class="danger" id="scrDel">Remove</button>` : ""}<button class="primary" id="scrSave">${r ? "Save" : "Upload"}</button></div>` : ""}`);
  if (r) {
    const url = await signed(r.storage_path).catch(fail);
    $("scrStage").innerHTML = isAudio(r.mime) ? `<audio src="${esc(url)}" controls autoplay style="width:90%;margin:20% 5% 0"></audio>` : r.mime.startsWith("image/") ? `<img src="${esc(url)}" alt="" style="width:100%;height:100%;object-fit:contain">` : `<video src="${esc(url)}" autoplay muted loop playsinline controls></video>`;
  }
  $("scrSave")?.addEventListener("click", async () => {
    const f = $("scrFile").files[0], btn = $("scrSave"); $("scrErr").textContent = "";
    if (!r && !f) return $("scrErr").textContent = "Choose a file first.";
    try {
      btn.disabled = true;
      let row = { project_id: S.P, screen_key: key, time_slot: t, weather: w, part, title: $("scrTitle").value.trim() || null, ai_notes: $("scrNotes").value || null };
      let oldPath = null;
      if (f) {
        if (f.size > MAX_BYTES && d.kind === "video" && !d.matrix && !r) return uploadScreenParts(d, f, part, btn);
        if (f.size > MAX_BYTES) throw new Error(`File is ${fmtSize(f.size)}; the limit is 50 MB.${d.kind === "video" ? (d.matrix ? " Export a smaller version." : " Use “Add next part” on an empty slot and it will auto-split.") : ""}`);
        if (!typeOk(mimeOf(f))) throw new Error("Wrong file type for this screen.");
        const { data: { session } } = await sb.auth.getSession();
        const safe = f.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");
        const path = `screens/${key}/${t}_${w}_p${part}-${Date.now()}-${safe}`;
        btn.textContent = "Uploading…";
        await tusUpload(f, path, session.access_token, pct => $("scrProg").style.width = pct + "%");
        const [wd, ht] = d.kind === "image" ? await imageSize(f) : [null, null];
        Object.assign(row, { storage_path: path, mime: mimeOf(f), size_bytes: f.size, duration_s: d.kind !== "image" ? await probeDuration(f) : null, width: wd, height: ht });
        oldPath = r?.storage_path || null;
      }
      const q = r ? sb.from("city_ed_screens").update(row).eq("id", r.id) : sb.from("city_ed_screens").insert(row);
      const { data, error } = await q.select().single();
      if (error) { if (row.storage_path) await sb.storage.from(C.bucket).remove([row.storage_path]); throw error; }
      if (oldPath) { await sb.storage.from(C.bucket).remove([oldPath]); thumbs.delete(r.id); urlCache.delete(oldPath); }
      S.screens = S.screens.filter(x => x.id !== data.id).concat(data);
      closeModal(); renderScreens(); toast("Saved");
    } catch (e) { $("scrErr").textContent = e.message || String(e); btn.disabled = false; btn.textContent = r ? "Save" : "Upload"; }
  });
  $("scrDel")?.addEventListener("click", async () => {
    if (!confirm(`Remove this ${d.name.toLowerCase()} (${where})?`)) return;
    const { error } = await sb.from("city_ed_screens").delete().eq("id", r.id);
    if (error) return fail(error);
    await sb.storage.from(C.bucket).remove([r.storage_path]);
    S.screens = S.screens.filter(x => x.id !== r.id); closeModal(); renderScreens(); toast("Removed");
  });
}

async function uploadScreenParts(d, f, firstPart, btn) {
  const say = (m, p) => { $("scrErr").textContent = ""; btn.textContent = m; if (p != null) $("scrProg").style.width = p + "%"; };
  try {
    btn.disabled = true;
    say("Reading the video…", 0);
    const dur = await fileDuration(f);
    const parts = await splitFile(f, dur, (m, p) => say(m, p));
    const { data: { session } } = await sb.auth.getSession();
    const base = ($("scrTitle").value.trim() || f.name.replace(/\.[^.]+$/, "")), notes = $("scrNotes").value || null;
    for (const [k, p] of parts.entries()) {
      const part = firstPart + k, path = `screens/${d.key}/any_any_p${part}-${Date.now()}.mp4`;
      await tusUpload(new File([p.blob], `part${part}.mp4`, { type: "video/mp4" }), path, session.access_token, pct => say(`Uploading part ${k + 1} of ${parts.length}… ${pct}%`, pct));
      const row = { project_id: S.P, screen_key: d.key, time_slot: "any", weather: "any", part, title: `${base} (part ${k + 1} of ${parts.length})`, ai_notes: notes, storage_path: path, mime: "video/mp4", size_bytes: p.blob.size, duration_s: p.end - p.start };
      const { data, error } = await sb.from("city_ed_screens").insert(row).select().single();
      if (error) { await sb.storage.from(C.bucket).remove([path]); throw error; }
      S.screens = S.screens.filter(x => x.id !== data.id).concat(data);
    }
    closeModal(); renderScreens(); toast(`Uploaded ${parts.length} parts. They play back to back.`, 5000);
  } catch (e) { console.error(e); $("scrErr").textContent = e.message || String(e); btn.disabled = false; btn.textContent = "Upload"; }
}

/* =================== AI INSTRUCTIONS =================== */
const AI_STATUS = [["open", "Open"], ["in_progress", "In progress"], ["done", "Done"], ["parked", "Parked"]];
const AI_AUD = [["all", "All AI staff"], ["claude", "Claude"], ["codex", "Codex"], ["nyx", "Nyx"], ["axle", "Axle"]];
const AI_SCOPE = [["global", "The whole game"], ["screen", "A game screen"], ["map_point", "A map point"], ["sequence", "A sequence"], ["video", "A video"]];
function scopeOpts(type, sel) {
  const list = type === "screen" ? SCREENS.map(d => [d.key, d.name]) : type === "map_point" ? S.points.map(p => [p.id, `${p.name} (${p.region})`])
    : type === "sequence" ? S.seqs.map(q => [q.id, q.name]) : type === "video" ? S.videos.map(v => [v.id, v.title]) : [];
  return `<option value="">Pick…</option>` + opts(list, sel);
}
function scopeName(i) {
  if (i.scope_type === "global") return "Whole game";
  const f = { screen: () => SCREENS.find(d => d.key === i.scope_ref)?.name, map_point: () => pointName(i.scope_ref), sequence: () => S.seqs.find(q => q.id === i.scope_ref)?.name, video: () => videoById(i.scope_ref)?.title }[i.scope_type];
  return f?.() || "(missing)";
}
$("aiFilter").addEventListener("input", renderAiList);
$("newAi").addEventListener("click", () => { if (!canEdit()) return toast("Your account can view but not edit."); S.aiCur = { id: null, title: "", body: "", scope_type: "global", scope_ref: null, audience: "all", status: "open", priority: 0 }; renderAiList(); renderAiEditor(); });
function renderAiList() {
  const f = $("aiFilter").value;
  $("aiList").innerHTML = S.ai.filter(i => !f || i.status === f).map(i => `<div class="item${S.aiCur?.id === i.id ? " on" : ""}" data-ai="${i.id}"><b>${esc(i.title)}</b><small>${esc(label(AI_STATUS, i.status))} · ${esc(label(AI_AUD, i.audience))} · ${esc(scopeName(i))}</small></div>`).join("") || `<p class="hint">No instructions yet.</p>`;
  if (!S.aiCur) renderAiEditor();
}
$("aiList").addEventListener("click", e => { const it = e.target.closest("[data-ai]"); if (!it) return; S.aiCur = { ...S.ai.find(i => i.id === it.dataset.ai) }; renderAiList(); renderAiEditor(); });
function renderAiEditor() {
  const i = S.aiCur, ro = canEdit() ? "" : " disabled";
  if (!i) { $("aiEditor").innerHTML = `<div class="empty">Instructions for the AI staff (Claude, Codex, Nyx, Axle).<br>Write what you want built or changed, and tie it to a screen, map point, sequence or video if it's about one.</div>`; return; }
  $("aiEditor").innerHTML = `
    <div class="fields">
      <label style="grid-column:1/-1">Title<input id="aiTitle" value="${esc(i.title)}" placeholder="e.g. Menu loop must crossfade between time slots"${ro}></label>
      <label>For<select id="aiAud"${ro}>${opts(AI_AUD, i.audience)}</select></label>
      <label>Status<select id="aiStatus"${ro}>${opts(AI_STATUS, i.status)}</select></label>
      <label>Priority (higher first)<input id="aiPri" type="number" value="${+i.priority || 0}"${ro}></label>
      <label>About<select id="aiScope"${ro}>${opts(AI_SCOPE, i.scope_type)}</select></label>
      ${i.scope_type !== "global" ? `<label>Which one<select id="aiRef"${ro}>${scopeOpts(i.scope_type, i.scope_ref)}</select></label>` : ""}
    </div>
    <label>Instructions<textarea id="aiBody" style="min-height:260px" placeholder="Describe exactly what you want. Plain words are fine."${ro}>${esc(i.body)}</textarea></label>
    <p class="err" id="aiErr"></p>
    ${canEdit() ? `<div class="bar">${i.id ? `<button class="danger" id="aiDel">Delete</button>` : ""}<button class="primary" id="aiSave">Save</button></div>` : ""}`;
  $("aiScope")?.addEventListener("input", () => { S.aiCur = { ...readAi(), scope_type: $("aiScope").value, scope_ref: null }; renderAiEditor(); });
  $("aiSave")?.addEventListener("click", saveAi);
  $("aiDel")?.addEventListener("click", async () => { if (!confirm("Delete this instruction?")) return; const { error } = await sb.from("city_ed_ai_instructions").delete().eq("id", i.id); if (error) return fail(error); S.ai = S.ai.filter(x => x.id !== i.id); S.aiCur = null; renderAiList(); toast("Deleted"); });
}
function readAi() { return { ...S.aiCur, title: $("aiTitle").value, body: $("aiBody").value, audience: $("aiAud").value, status: $("aiStatus").value, priority: +$("aiPri").value || 0, scope_type: $("aiScope").value, scope_ref: $("aiRef")?.value || null }; }
async function saveAi() {
  const i = readAi(); $("aiErr").textContent = "";
  if (!i.title.trim()) return $("aiErr").textContent = "Give it a title.";
  if (i.scope_type !== "global" && !i.scope_ref) return $("aiErr").textContent = "Pick which one it's about.";
  const row = { project_id: S.P, title: i.title.trim(), body: i.body, audience: i.audience, status: i.status, priority: i.priority, scope_type: i.scope_type, scope_ref: i.scope_type === "global" ? null : i.scope_ref };
  const { data, error } = i.id ? await sb.from("city_ed_ai_instructions").update(row).eq("id", i.id).select().single() : await sb.from("city_ed_ai_instructions").insert(row).select().single();
  if (error) return $("aiErr").textContent = error.message;
  S.ai = [data, ...S.ai.filter(x => x.id !== data.id)].sort((a, b) => b.priority - a.priority);
  S.aiCur = { ...data }; renderAiList(); renderAiEditor(); toast("Saved");
}

/* =================== CUT & MERGE =================== */
async function addToLibrary(out, title, from, notes, onPct) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error("Signed out. Sign in again.");
  const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "clip";
  const path = `videos/${from?.map_point_id || "unsorted"}/${Date.now()}-${safe}.${out.ext}`;
  await tusUpload(new File([out.blob], `${safe}.${out.ext}`, { type: out.mime }), path, session.access_token, onPct);
  const row = { project_id: S.P, title, storage_path: path, mime: out.mime, size_bytes: out.blob.size, duration_s: out.duration, map_point_id: from?.map_point_id || null, region: from?.region || null, time_slot: from?.time_slot || "any", weather: from?.weather || "any", tags: from?.tags || [], notes };
  const { data, error } = await sb.from("city_ed_videos").insert(row).select().single();
  if (error) { await sb.storage.from(C.bucket).remove([path]); throw error; }
  S.videos.unshift(data);
}
const venues = window.makeVenues({ sb, S, $, esc, toast, fail, uid, signed, canEdit, modal, closeModal, opts, fmtDur, fmtSize, bucket: C.bucket, maxBytes: MAX_BYTES, mimeOf, isAudio });
const studio = window.makeStudio({ $, esc, toast, fail, uid, fmtDur, fmtSize, signed, videoById, canEdit, addToLibrary, maxBytes: MAX_BYTES, videos: () => onlyVideos() });

/* ---------- Keyboard: Ctrl/Cmd+Z undo, Ctrl+Shift+Z or Ctrl+Y redo ---------- */
document.addEventListener("keydown", e => {
  if (!$("modal").hidden) return;
  const inStudio = !$("v-studio").hidden, inSeq = !$("v-sequences").hidden && !!S.cur;
  if (!inStudio && !inSeq) return;
  const typing = e.target.matches?.("input:not([type=range]):not([type=checkbox]), textarea, select");
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y")) {
    if (typing) return; // inside a text box the browser's own undo applies
    e.preventDefault();
    const h = inStudio ? studio.history : seqHistory;
    k === "y" || e.shiftKey ? h.redo() : h.undo();
  } else if (inStudio && !typing) studio.key(e);
});

window.addEventListener("beforeunload", e => { if (S.dirty || studio.dirty || venues.dirty) { e.preventDefault(); e.returnValue = ""; } });
boot().catch(fail);
}
