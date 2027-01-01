/* Interiors + venues.
 * Interiors (staff): per building and level, a floor-plan image with zones (max occupancy), seats and speakers.
 *   Coordinates are fractions of the image (0–1). Speaker radius is in meters, scaled by the interior's real width.
 * Venue (owners + staff): dancer schedule by stage and Eastern time, music library and playlists routed to speakers.
 *   Venue owners (e.g. a club owner) see only the Venue tab, for the buildings they own.
 */
window.makeVenues = function makeVenues(ctx) {
  const { sb, S, $, esc, toast, fail, uid, signed, canEdit, modal, closeModal, opts, fmtDur, fmtSize, bucket, maxBytes, mimeOf, isAudio } = ctx;

  const ZONE_KINDS = [
    ["room", "Room", "#8a93b8"], ["stage", "Stage", "#ff2e88"], ["dance_pole", "Pole / podium", "#ff5fb0"], ["dance_floor", "Dance floor", "#b36bff"],
    ["seating", "Seating area", "#19e3d6"], ["bar", "Bar", "#ffb547"], ["vip", "VIP", "#ffd45c"], ["private", "Private room", "#ff7a59"],
    ["entrance", "Entrance", "#5cff9d"], ["restroom", "Restroom", "#6fa8ff"], ["staff", "Staff only", "#ff5a5a"]
  ];
  const SEAT_KINDS = [["chair", "Chair"], ["stool", "Bar stool"], ["booth", "Booth seat"], ["couch", "Couch seat"], ["vip", "VIP seat"], ["bed", "Bed"]];
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const zoneColor = k => (ZONE_KINDS.find(z => z[0] === k) || ZONE_KINDS[0])[2];
  const IMG_RE = /^image\/(png|jpeg|webp)$/;
  const buildingPoints = () => S.points.filter(p => ["building", "location"].includes(p.kind));
  const ptName = id => (S.points.find(p => p.id === id) || {}).name || id;

  /* =================== INTERIORS =================== */
  const I = { point: null, list: [], cur: null, tool: "select", sel: null, img: null, dirty: false, drag: null };
  const hist = window.makeHistory({
    read: () => ({ layout: I.cur?.layout, sel: I.sel }),
    write: s => { I.cur.layout = s.layout; I.sel = s.sel; I.dirty = true; draw(); panel(); },
    onChange: () => { const u = $("inUndo"), r = $("inRedo"); if (u) { u.disabled = !hist.undos; r.disabled = !hist.redos; } }
  });

  async function openInteriors() {
    const bp = buildingPoints();
    if (!I.point || !bp.some(p => p.id === I.point)) I.point = bp[0]?.id || null;
    $("inPoint").innerHTML = bp.map(p => `<option value="${esc(p.id)}"${p.id === I.point ? " selected" : ""}>${esc(p.name)} · ${esc(p.region)}</option>`).join("");
    await loadInteriors();
  }
  async function loadInteriors(keepLevel) {
    if (!I.point) { $("inBody").innerHTML = `<div class="empty">Add a building or location on the Map points tab first.</div>`; return; }
    const { data, error } = await sb.from("city_ed_interiors").select("*").eq("point_id", I.point).order("sort_order").order("level_label");
    if (error) return fail(error);
    I.list = data;
    I.cur = data.find(x => x.id === keepLevel) || data[0] || null;
    I.sel = null; I.dirty = false; hist.clear();
    renderLevels(); await loadImage(); render();
  }
  function renderLevels() {
    $("inLevels").innerHTML = I.list.map(l => `<button class="small${l.id === I.cur?.id ? " on" : ""}" data-lvl="${l.id}">${esc(l.level_label)}</button>`).join("") +
      (canEdit() ? `<button class="small ghost" id="inAddLvl">+ Level</button>` : "");
  }
  async function loadImage() {
    I.img = null;
    if (I.cur?.image_path) { try { I.img = await signed(I.cur.image_path); } catch (e) { fail(e); } }
  }
  const aspect = () => (I.cur?.image_w && I.cur?.image_h) ? I.cur.image_h / I.cur.image_w : 0.62;
  const widthM = () => +I.cur?.width_m || 30;
  const L = () => I.cur.layout;

  function seatsIn(z) { return L().seats.filter(s => s.x >= z.x && s.x <= z.x + z.w && s.y >= z.y && s.y <= z.y + z.h).length; }
  function totals() {
    const zones = L().zones, seats = L().seats.length, cap = zones.reduce((n, z) => n + (+z.cap || 0), 0);
    return { zones: zones.length, seats, cap, speakers: L().speakers.length };
  }

  function render() {
    const body = $("inBody");
    if (!I.cur) {
      body.innerHTML = `<div class="empty">No interior for ${esc(ptName(I.point))} yet.${canEdit() ? `<br><br><button class="primary" id="inCreate">Create the main floor</button>` : ""}</div>`;
      return;
    }
    const ed = canEdit();
    body.innerHTML = `
      <div class="in-top">
        <label>Level name<input id="inLabel" value="${esc(I.cur.level_label)}" ${ed ? "" : "disabled"}></label>
        <label>Max occupancy (whole level)<input id="inMax" type="number" min="0" value="${I.cur.max_occupancy ?? ""}" placeholder="e.g. 120" ${ed ? "" : "disabled"}></label>
        <label>Real width, meters<input id="inWidth" type="number" min="1" step="0.5" value="${I.cur.width_m ?? ""}" placeholder="30" title="Used to size speaker ranges" ${ed ? "" : "disabled"}></label>
        ${ed ? `<label class="btnlike" for="inImg">${I.cur.image_path ? "Replace floor plan" : "Upload floor plan"}</label><input type="file" id="inImg" class="vh">` : ""}
      </div>
      ${ed ? `<div class="row in-tools" role="toolbar" aria-label="Interior tools">
        ${[["select", "↖ Select / move"], ["zone", "▭ Draw zone"], ["seat", "● Place seat"], ["speaker", "◎ Place speaker"]].map(([k, t]) => `<button class="small${I.tool === k ? " on" : ""}" data-tool="${k}">${t}</button>`).join("")}
        <span class="grow"></span>
        <button class="small" id="inUndo" title="Ctrl+Z">↶</button><button class="small" id="inRedo" title="Ctrl+Shift+Z">↷</button>
        <button class="small danger" id="inDelSel" disabled>Delete selected</button>
        <button class="primary small" id="inSave">${I.dirty ? "Save changes" : "Saved"}</button>
      </div>` : ""}
      <div class="in-wrap">
        <div class="in-canvas" id="inCanvas" style="aspect-ratio:${1 / aspect()}">
          ${I.img ? `<img src="${esc(I.img)}" alt="Floor plan of ${esc(I.cur.level_label)}" draggable="false">` : `<div class="in-noimg">Upload a floor plan image (PNG, JPG or WebP), then draw zones, seats and speakers on it.<br>You can also draw on the blank grid.</div>`}
          <svg id="inSvg" viewBox="0 0 1000 ${Math.round(1000 * aspect())}" preserveAspectRatio="none"></svg>
        </div>
        <aside class="in-side">
          <div id="inTotals"></div>
          <div id="inPanel"></div>
        </aside>
      </div>
      <p class="hint">Zones carry their own max occupancy; seats inside a zone are counted automatically. Speakers play the venue's music. Players hear it louder the closer they stand (proximity audio), out to the speaker's range.</p>`;
    draw(); panel(); syncBtns();
  }
  function syncBtns() {
    const d = $("inDelSel"); if (d) d.disabled = !I.sel;
    const s = $("inSave"); if (s) s.textContent = I.dirty ? "Save changes" : "Saved";
    const u = $("inUndo"), r = $("inRedo"); if (u) { u.disabled = !hist.undos; r.disabled = !hist.redos; }
  }
  function changed(key) { I.dirty = true; syncBtns(); if (key !== "quiet") draw(); }

  function draw() {
    const svg = $("inSvg"); if (!svg || !I.cur) return;
    const H = 1000 * aspect(), k = 1000;
    const grid = !I.img ? `<defs><pattern id="ing" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" fill="none" stroke="rgba(255,255,255,.07)"/></pattern></defs><rect width="1000" height="${H}" fill="url(#ing)"/>` : "";
    const zones = L().zones.map(z => {
      const c = zoneColor(z.kind), sel = I.sel?.id === z.id;
      const x = z.x * k, y = z.y * H, w = z.w * k, h = z.h * H;
      return `<g class="in-z${sel ? " sel" : ""}" data-id="${z.id}" data-t="zone">
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${c}" fill-opacity="${sel ? .26 : .14}" stroke="${c}" stroke-width="${sel ? 3 : 1.6}" ${z.kind === "staff" ? 'stroke-dasharray="8 6"' : ""}/>
        <text x="${x + 8}" y="${y + 20}" fill="${c}" class="in-zl">${esc(z.name || "Zone")}</text>
        <text x="${x + 8}" y="${y + 38}" class="in-zs">${z.cap ? `max ${z.cap}` : ""}${seatsIn(z) ? ` · ${seatsIn(z)} seats` : ""}</text>
        ${sel && canEdit() ? `<rect class="in-h" data-h="se" x="${x + w - 9}" y="${y + h - 9}" width="18" height="18" rx="4"/>` : ""}
      </g>`;
    }).join("");
    const rpx = m => m / widthM() * 1000;
    const speakers = L().speakers.map(s => {
      const sel = I.sel?.id === s.id;
      return `<g class="in-sp${sel ? " sel" : ""}" data-id="${s.id}" data-t="speaker">
        <circle cx="${s.x * k}" cy="${s.y * H}" r="${rpx(s.r || 8)}" fill="url(#spg)" stroke="#19e3d6" stroke-opacity="${sel ? .9 : .35}" stroke-dasharray="4 6"/>
        <circle cx="${s.x * k}" cy="${s.y * H}" r="11" fill="#07080d" stroke="#19e3d6" stroke-width="${sel ? 4 : 2.5}"/>
        <path d="M${s.x * k - 4} ${s.y * H - 4}h3l4-4v16l-4-4h-3z" fill="#19e3d6"/>
      </g>`;
    }).join("");
    const seats = L().seats.map(s => {
      const sel = I.sel?.id === s.id;
      return `<circle class="in-st${sel ? " sel" : ""}" data-id="${s.id}" data-t="seat" cx="${s.x * k}" cy="${s.y * H}" r="${sel ? 9 : 7}" fill="${s.kind === "vip" ? "#ffd45c" : "#eef0f7"}" stroke="#07080d" stroke-width="2"/>`;
    }).join("");
    const ghost = I.drag?.mode === "draw" ? `<rect x="${Math.min(I.drag.x0, I.drag.x1) * k}" y="${Math.min(I.drag.y0, I.drag.y1) * H}" width="${Math.abs(I.drag.x1 - I.drag.x0) * k}" height="${Math.abs(I.drag.y1 - I.drag.y0) * H}" rx="6" fill="rgba(255,46,136,.12)" stroke="#ff2e88" stroke-width="2" stroke-dasharray="6 5"/>` : "";
    svg.innerHTML = `<defs><radialGradient id="spg"><stop offset="0" stop-color="#19e3d6" stop-opacity=".22"/><stop offset="1" stop-color="#19e3d6" stop-opacity="0"/></radialGradient></defs>${grid}${zones}${speakers}${seats}${ghost}`;
    const t = totals(), max = +I.cur.max_occupancy || 0;
    $("inTotals").innerHTML = `<div class="in-stats">
      <div><b>${max || "–"}</b><small>max occupancy</small></div><div><b>${t.seats}</b><small>seats</small></div>
      <div><b>${t.zones}</b><small>zones</small></div><div><b>${t.speakers}</b><small>speakers</small></div></div>
      ${max && t.cap > max ? `<p class="warn">Zone limits add up to ${t.cap}, more than the level's ${max}. The level limit wins.</p>` : ""}
      ${max && t.seats > max ? `<p class="warn">${t.seats} seats but only ${max} people allowed.</p>` : ""}`;
  }

  function panel() {
    const p = $("inPanel"); if (!p || !I.cur) return;
    const s = I.sel && findSel(), ed = canEdit(), dis = ed ? "" : "disabled";
    if (!s) {
      p.innerHTML = `<h3>${ed ? "Tap something to edit it" : "Layout"}</h3>
        ${ed ? `<p class="hint">${{ select: "Drag zones, seats and speakers to move them. Drag a zone's corner to resize.", zone: "Drag across the plan to draw a zone.", seat: "Tap to drop a seat. Keep tapping to place a row.", speaker: "Tap to place a speaker." }[I.tool]}</p>` : ""}
        <div class="in-legend">${ZONE_KINDS.map(([, n, c]) => `<span><i style="background:${c}"></i>${esc(n)}</span>`).join("")}</div>`;
      return;
    }
    if (I.sel.t === "zone") p.innerHTML = `<h3>Zone</h3><div class="fields1">
      <label>Name<input data-f="name" value="${esc(s.name || "")}" ${dis}></label>
      <label>Kind<select data-f="kind" ${dis}>${opts(ZONE_KINDS.map(z => [z[0], z[1]]), s.kind)}</select></label>
      <label>Max occupancy<input data-f="cap" type="number" min="0" value="${s.cap ?? ""}" placeholder="no limit" ${dis}></label>
      <p class="hint">${seatsIn(s)} seat${seatsIn(s) === 1 ? "" : "s"} inside.${["stage", "dance_pole"].includes(s.kind) ? " Dancers can be scheduled here on the Venue tab." : ""}</p></div>`;
    else if (I.sel.t === "seat") p.innerHTML = `<h3>Seat</h3><div class="fields1">
      <label>Kind<select data-f="kind" ${dis}>${opts(SEAT_KINDS, s.kind)}</select></label>
      <label>Label (optional)<input data-f="label" value="${esc(s.label || "")}" placeholder="e.g. Booth 3" ${dis}></label></div>`;
    else p.innerHTML = `<h3>Speaker</h3><div class="fields1">
      <label>Name<input data-f="name" value="${esc(s.name || "")}" placeholder="e.g. Main stage left" ${dis}></label>
      <label>Range: <output id="inROut">${s.r || 8} m</output><input data-f="r" type="range" min="2" max="60" step="1" value="${s.r || 8}" ${dis}></label>
      <label>Volume: <output id="inVOut">${Math.round((s.vol ?? 1) * 100)}%</output><input data-f="vol" type="range" min="0" max="1" step="0.05" value="${s.vol ?? 1}" ${dis}></label>
      <p class="hint">Full volume at the speaker, fading to silence at the edge of its range. Pick which playlists use it on the Venue tab.</p></div>`;
  }
  function findSel() { const arr = { zone: L().zones, seat: L().seats, speaker: L().speakers }[I.sel.t]; return arr?.find(x => x.id === I.sel.id); }

  // Panel edits
  document.addEventListener("input", e => {
    const f = e.target.dataset?.f; if (!f || !e.target.closest("#inPanel")) return;
    const s = findSel(); if (!s) return;
    hist.record("f:" + I.sel.id + f);
    let v = e.target.value;
    if (f === "cap") v = v === "" ? null : Math.max(0, parseInt(v, 10) || 0);
    if (f === "r" || f === "vol") v = +v;
    s[f] = v;
    if (f === "r") $("inROut").textContent = v + " m";
    if (f === "vol") $("inVOut").textContent = Math.round(v * 100) + "%";
    changed();
  });
  document.addEventListener("change", e => { if (e.target.dataset?.f === "kind" && e.target.closest("#inPanel")) panel(); });

  // Pointer work on the plan
  function toUV(e) { const r = $("inSvg").getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; }
  const clamp01 = v => Math.min(1, Math.max(0, v));
  document.addEventListener("pointerdown", e => {
    const svg = e.target.closest?.("#inSvg"); if (!svg || !I.cur) return;
    const p = toUV(e), hit = e.target.closest("[data-id]"), handle = e.target.dataset.h;
    if (!canEdit()) { if (hit) { I.sel = { t: hit.dataset.t, id: hit.dataset.id }; draw(); panel(); } return; }
    e.preventDefault(); svg.setPointerCapture(e.pointerId);
    if (I.tool === "zone") { I.drag = { mode: "draw", x0: p.x, y0: p.y, x1: p.x, y1: p.y }; return; }
    if (I.tool === "seat" || I.tool === "speaker") {
      hist.record();
      const item = I.tool === "seat" ? { id: uid(), x: p.x, y: p.y, kind: "chair" } : { id: uid(), x: p.x, y: p.y, r: 8, vol: 1, name: `Speaker ${L().speakers.length + 1}` };
      (I.tool === "seat" ? L().seats : L().speakers).push(item);
      I.sel = { t: I.tool, id: item.id }; changed(); panel(); return;
    }
    if (hit) {
      I.sel = { t: hit.dataset.t, id: hit.dataset.id };
      const s = findSel();
      I.drag = handle ? { mode: "resize", s, p0: p, w0: s.w, h0: s.h } : { mode: "move", s, p0: p, x0: s.x, y0: s.y, moved: false };
    } else I.sel = null;
    draw(); panel(); syncBtns();
  });
  document.addEventListener("pointermove", e => {
    if (!I.drag || !$("inSvg")) return;
    const p = toUV(e), d = I.drag;
    if (d.mode !== "draw" && !d.rec) { hist.record(); d.rec = true; }
    if (d.mode === "draw") { d.x1 = p.x; d.y1 = p.y; }
    else if (d.mode === "move") {
      const dx = p.x - d.p0.x, dy = p.y - d.p0.y; d.moved = d.moved || Math.abs(dx) + Math.abs(dy) > 0.003;
      if (d.s.w != null) { d.s.x = clamp01(Math.min(d.x0 + dx, 1 - d.s.w)); d.s.y = clamp01(Math.min(d.y0 + dy, 1 - d.s.h)); }
      else { d.s.x = clamp01(d.x0 + dx); d.s.y = clamp01(d.y0 + dy); }
    } else if (d.mode === "resize") { d.s.w = Math.max(0.02, Math.min(d.w0 + p.x - d.p0.x, 1 - d.s.x)); d.s.h = Math.max(0.02, Math.min(d.h0 + p.y - d.p0.y, 1 - d.s.y)); }
    if (d.mode !== "draw") I.dirty = true;
    draw();
  });
  document.addEventListener("pointerup", () => {
    const d = I.drag; if (!d) return; I.drag = null;
    if (d.mode === "draw") {
      const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1), w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
      if (w > 0.02 && h > 0.02) {
        hist.record();
        const z = { id: uid(), name: `Zone ${L().zones.length + 1}`, kind: "room", x, y, w, h, cap: null };
        L().zones.push(z); I.sel = { t: "zone", id: z.id }; I.tool = "select";
        document.querySelectorAll("[data-tool]").forEach(b => b.classList.toggle("on", b.dataset.tool === "select"));
      }
      changed(); panel(); return;
    }
    syncBtns(); draw(); panel();
  });

  document.addEventListener("click", async e => {
    if (!e.target.closest?.("#v-interiors")) return;
    const t = e.target;
    if (t.dataset.tool) { I.tool = t.dataset.tool; document.querySelectorAll("[data-tool]").forEach(b => b.classList.toggle("on", b === t)); panel(); }
    else if (t.dataset.lvl) { if (I.dirty && !confirm("Leave this level without saving?")) return; I.cur = I.list.find(l => l.id === t.dataset.lvl); I.sel = null; I.dirty = false; hist.clear(); renderLevels(); await loadImage(); render(); }
    else if (t.id === "inAddLvl" || t.id === "inCreate") addLevel();
    else if (t.id === "inDelSel" && I.sel) { hist.record(); const k = { zone: "zones", seat: "seats", speaker: "speakers" }[I.sel.t]; L()[k] = L()[k].filter(x => x.id !== I.sel.id); I.sel = null; changed(); panel(); }
    else if (t.id === "inSave") saveInterior();
    else if (t.id === "inUndo") hist.undo();
    else if (t.id === "inRedo") hist.redo();
  });
  document.addEventListener("change", async e => {
    if (e.target.id === "inPoint") { if (I.dirty && !confirm("Leave without saving?")) { e.target.value = I.point; return; } I.point = e.target.value; loadInteriors(); }
    else if (e.target.id === "inImg") { const f = e.target.files[0]; e.target.value = ""; if (f) uploadPlan(f); }
    else if (["inLabel", "inMax", "inWidth"].includes(e.target.id)) {
      const v = e.target.value;
      if (e.target.id === "inLabel") I.cur.level_label = v.trim() || "Main floor";
      if (e.target.id === "inMax") I.cur.max_occupancy = v === "" ? null : Math.max(0, parseInt(v, 10) || 0);
      if (e.target.id === "inWidth") I.cur.width_m = v === "" ? null : Math.max(1, +v);
      changed();
    }
  });
  document.addEventListener("keydown", e => {
    if ($("v-interiors")?.hidden || !$("modal").hidden || !canEdit()) return;
    if (e.target.matches?.("input, textarea, select")) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y")) { e.preventDefault(); k === "y" || e.shiftKey ? hist.redo() : hist.undo(); }
    else if ((k === "delete" || k === "backspace") && I.sel) { e.preventDefault(); $("inDelSel")?.click(); }
  });

  async function addLevel() {
    const name = I.list.length ? prompt("Name of the new level (e.g. Upstairs, VIP mezzanine):", "") : "Main floor";
    if (!name) return;
    const { data, error } = await sb.from("city_ed_interiors").insert({ project_id: S.P, point_id: I.point, level_label: name.trim(), sort_order: I.list.length }).select().single();
    if (error) return fail(error);
    await loadInteriors(data.id); toast(`Added ${data.level_label}`);
  }
  async function saveInterior() {
    const c = I.cur;
    const { error } = await sb.from("city_ed_interiors").update({ level_label: c.level_label, max_occupancy: c.max_occupancy, width_m: c.width_m, layout: c.layout, updated_at: new Date().toISOString() }).eq("id", c.id);
    if (error) return fail(error);
    I.dirty = false; syncBtns(); renderLevels(); toast("Interior saved");
  }
  async function uploadPlan(f) {
    const mime = mimeOf(f);
    if (!IMG_RE.test(mime)) return toast("Floor plans must be PNG, JPG or WebP.");
    if (f.size > maxBytes) return toast("That image is over 50 MB.");
    const [w, h] = await new Promise(res => { const i = new Image(), u = URL.createObjectURL(f); i.onload = () => { res([i.naturalWidth, i.naturalHeight]); URL.revokeObjectURL(u); }; i.onerror = () => res([null, null]); i.src = u; });
    const path = `interiors/${I.point}/${Date.now()}.${mime.split("/")[1].replace("jpeg", "jpg")}`;
    toast("Uploading floor plan…", 8000);
    const up = await sb.storage.from(bucket).upload(path, f, { contentType: mime });
    if (up.error) return fail(up.error);
    const old = I.cur.image_path;
    const { error } = await sb.from("city_ed_interiors").update({ image_path: path, image_w: w, image_h: h }).eq("id", I.cur.id);
    if (error) { await sb.storage.from(bucket).remove([path]); return fail(error); }
    if (old) sb.storage.from(bucket).remove([old]);
    Object.assign(I.cur, { image_path: path, image_w: w, image_h: h });
    await loadImage(); render(); toast("Floor plan uploaded");
  }

  /* =================== VENUE (owners + staff) =================== */
  const V = { point: null, interiors: [], schedule: [], tracks: [], playlists: [] };
  const myVenues = () => canEdit() ? buildingPoints() : S.points.filter(p => (S.me?.venues || []).includes(p.id));
  const stages = () => V.interiors.flatMap(l => l.layout.zones.filter(z => ["stage", "dance_pole", "dance_floor", "vip", "private"].includes(z.kind)).map(z => ({ ...z, level: l.level_label })));
  const speakersAll = () => V.interiors.flatMap(l => l.layout.speakers.map(s => ({ ...s, level: l.level_label })));
  const stageName = id => { const z = stages().find(s => s.id === id); return z ? `${z.name}${V.interiors.length > 1 ? ` (${z.level})` : ""}` : "Any stage"; };
  const hm = t => (t || "").slice(0, 5);
  const toMin = t => { const [h, m] = (t || "0:0").split(":").map(Number); return h * 60 + m; };
  function etNow() {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit", hour12: false }).formatToParts(new Date());
    return { day: DAYS.indexOf(p.find(x => x.type === "weekday").value), min: (+p.find(x => x.type === "hour").value % 24) * 60 + +p.find(x => x.type === "minute").value };
  }
  // Is a (days, start, end) window live now? End before start runs past midnight and counts for the start day.
  function liveNow(days, start, end) {
    if (!start || !end) return days.includes(etNow().day);
    const { day, min } = etNow(), s = toMin(start), e = toMin(end);
    if (s <= e) return days.includes(day) && min >= s && min < e;
    return (days.includes(day) && min >= s) || (days.includes((day + 6) % 7) && min < e);
  }

  async function openVenue() {
    const vs = myVenues();
    if (!V.point || !vs.some(p => p.id === V.point)) V.point = (vs.find(p => /vixen/i.test(p.name)) || vs[0])?.id || null;
    $("vnPoint").innerHTML = vs.map(p => `<option value="${esc(p.id)}"${p.id === V.point ? " selected" : ""}>${esc(p.name)}</option>`).join("");
    $("vnPoint").disabled = vs.length < 2;
    await loadVenue();
  }
  async function loadVenue() {
    if (!V.point) { $("vnBody").innerHTML = `<div class="empty">No venue assigned to this account yet.</div>`; return; }
    const q = t => sb.from(t).select("*").eq("point_id", V.point);
    const [a, b, c, d] = await Promise.all([q("city_ed_interiors").order("sort_order"), q("city_ed_venue_schedule").order("start_time"), q("city_ed_venue_tracks").order("created_at", { ascending: false }), q("city_ed_venue_playlists").order("sort_order")]);
    for (const r of [a, b, c, d]) if (r.error) return fail(r.error);
    V.interiors = a.data; V.schedule = b.data; V.tracks = c.data; V.playlists = d.data;
    renderVenue();
    if (S.me?.owner) renderOwners();
  }
  function renderVenue() {
    const live = V.schedule.filter(s => s.active && liveNow(s.days, s.start_time, s.end_time));
    const pl = V.playlists.filter(p => p.active && p.tracks.length && liveNow(p.days, p.start_time, p.end_time));
    $("vnBody").innerHTML = `
      <div class="vn-now">
        <div><small>ON STAGE NOW</small><b>${live.length ? live.map(s => `${esc(s.performer)} <span>· ${esc(stageName(s.stage))}</span>`).join("<br>") : "Nobody scheduled"}</b></div>
        <div><small>PLAYING NOW</small><b>${pl.length ? pl.map(p => `${esc(p.name)} <span>· ${p.speakers.length ? p.speakers.length + " speaker" + (p.speakers.length === 1 ? "" : "s") : "whole building"}</span>`).join("<br>") : "Silence"}</b></div>
      </div>
      ${!V.interiors.length ? `<p class="warn">This building has no interior map yet, so there are no stages or speakers to pick. Staff can draw one on the Interiors tab.</p>` : ""}
      <section class="vn-sec">
        <div class="row between"><h3>Dancer schedule</h3><button class="primary small" id="vnAddShift">+ Add set</button></div>
        <p class="hint">Who dances on which stage, and when. City time (Eastern). A set that ends after midnight belongs to the night it starts.</p>
        ${weekGrid()}
        <div class="scroll"><table><thead><tr><th>Dancer</th><th>Stage</th><th>Days</th><th>Time</th><th></th></tr></thead><tbody>
        ${V.schedule.map(s => `<tr class="${s.active ? "" : "off"}"><td>${esc(s.performer)}</td><td>${esc(stageName(s.stage))}</td><td>${s.days.length === 7 ? "Every day" : s.days.map(d => DAYS[d]).join(" ")}</td><td>${hm(s.start_time)}–${hm(s.end_time)}</td><td><button class="small" data-shift="${s.id}">Edit</button></td></tr>`).join("") || `<tr><td colspan="5" class="hint">No sets yet.</td></tr>`}
        </tbody></table></div>
      </section>
      <section class="vn-sec">
        <div class="row between"><h3>Music library</h3><span><label class="btnlike small" for="vnTrackIn">+ Upload songs</label><input type="file" id="vnTrackIn" class="vh" multiple></span></div>
        <p class="hint">WAV, MP3, OGG or M4A, under 50 MB each.</p>
        <div id="vnTrackProg"></div>
        <div class="vn-tracks">${V.tracks.map(t => `<div class="qitem row between"><span>♪ <b>${esc(t.title)}</b>${t.artist ? ` · ${esc(t.artist)}` : ""} <small class="hint">${fmtDur(t.duration_s)} · ${fmtSize(t.size_bytes)}</small></span><span class="row"><button class="small" data-play="${t.id}">▶</button><button class="small danger" data-deltrack="${t.id}">Delete</button></span></div>`).join("") || `<p class="hint">No songs yet.</p>`}</div>
        <audio id="vnAudio" controls hidden></audio>
      </section>
      <section class="vn-sec">
        <div class="row between"><h3>Playlists</h3><button class="primary small" id="vnAddPl">+ New playlist</button></div>
        <p class="hint">Each playlist plays through the speakers you pick. If none are picked, it plays through every speaker in the building. Players hear the nearest speakers loudest.</p>
        ${V.playlists.map(p => `<div class="qitem row between ${p.active ? "" : "off"}"><span><b>${esc(p.name)}</b> <small class="hint">${p.tracks.length} song${p.tracks.length === 1 ? "" : "s"} · ${p.speakers.length ? p.speakers.map(id => esc((speakersAll().find(s => s.id === id) || {}).name || "?")).join(", ") : "whole building"} · ${p.start_time ? `${hm(p.start_time)}–${hm(p.end_time)}` : "all day"}${p.days.length < 7 ? " · " + p.days.map(d => DAYS[d]).join(" ") : ""}${p.shuffle ? " · shuffle" : ""} · vol ${Math.round(p.volume * 100)}%</small></span><button class="small" data-pl="${p.id}">Edit</button></div>`).join("") || `<p class="hint">No playlists yet.</p>`}
      </section>
      ${S.me?.owner ? `<section class="vn-sec"><h3>Venue owners</h3><p class="hint">Owners can change this venue's dancer schedule and music, and nothing else in the editor. They sign in with their Sexxtopia account.</p>
        <form id="vnOwnForm" class="row"><input id="vnOwnEmail" type="email" placeholder="owner's account email" required><button class="primary" type="submit">Add owner</button></form><p class="err" id="vnOwnErr"></p><div id="vnOwners"></div></section>` : ""}`;
  }
  function weekGrid() {
    if (!V.schedule.length) return "";
    const rows = stages().length ? [...new Set(V.schedule.map(s => s.stage || ""))] : [""];
    const { day, min } = etNow();
    const bar = (s, d) => {
      const a = toMin(s.start_time), b = toMin(s.end_time), spans = [];
      if (s.days.includes(d)) spans.push([a, a < b ? b : 1440]);
      if (a >= b && s.days.includes((d + 6) % 7)) spans.push([0, b]);
      return spans.map(([x, y]) => `<i class="${s.active ? "" : "off"}" style="left:${x / 14.4}%;width:${Math.max(.6, (y - x) / 14.4)}%" title="${esc(s.performer)} ${hm(s.start_time)}–${hm(s.end_time)}">${esc(s.performer)}</i>`).join("");
    };
    return `<div class="wk">${rows.map(st => `<div class="wk-stage">${esc(stageName(st))}</div>` + DAYS.map((dn, d) => `<div class="wk-row"><span class="${d === day ? "today" : ""}">${dn}</span><div class="wk-bar">${d === day ? `<b class="wk-now" style="left:${min / 14.4}%"></b>` : ""}${V.schedule.filter(s => (s.stage || "") === st).map(s => bar(s, d)).join("")}</div></div>`).join("")).join("")}
      <div class="wk-row wk-axis"><span></span><div>${[0, 6, 12, 18].map(h => `<em style="left:${h / .24}%">${h === 0 ? "12a" : h === 12 ? "12p" : h < 12 ? h + "a" : h - 12 + "p"}</em>`).join("")}</div></div></div>`;
  }
  const dayPicker = (sel) => `<div class="days">${DAYS.map((d, i) => `<label class="dchip"><input type="checkbox" data-day="${i}" ${sel.includes(i) ? "checked" : ""}><span>${d}</span></label>`).join("")}</div>`;
  const readDays = () => [...document.querySelectorAll("[data-day]:checked")].map(x => +x.dataset.day);

  function editShift(s) {
    const isNew = !s; s = s || { performer: "", stage: stages()[0]?.id || null, days: [4, 5, 6], start_time: "21:00", end_time: "02:00", note: "", active: true };
    modal(`<div class="row between"><h3>${isNew ? "Add a set" : "Edit set"}</h3><button class="small ghost" data-close>Close</button></div>
      <div class="fields">
        <label>Dancer<input id="shName" value="${esc(s.performer)}" placeholder="Stage name"></label>
        <label>Stage<select id="shStage"><option value="">Any stage</option>${stages().map(z => `<option value="${z.id}"${z.id === s.stage ? " selected" : ""}>${esc(z.name)}${V.interiors.length > 1 ? ` (${esc(z.level)})` : ""}</option>`).join("")}</select></label>
        <label>Starts<input id="shStart" type="time" value="${hm(s.start_time)}"></label>
        <label>Ends<input id="shEnd" type="time" value="${hm(s.end_time)}"></label>
      </div>
      <label>Days</label>${dayPicker(s.days)}
      <label>Note (optional)<input id="shNote" value="${esc(s.note || "")}" placeholder="e.g. feature set, costume theme"></label>
      <label class="row"><input type="checkbox" id="shActive" style="width:auto;min-height:0" ${s.active ? "checked" : ""}> Active</label>
      <p class="err" id="shErr"></p>
      <div class="bar">${!isNew ? `<button class="danger" id="shDel">Delete</button>` : ""}<button class="primary" id="shSave">Save</button></div>`);
    $("shSave").onclick = async () => {
      const row = { project_id: S.P || "sexxtopia-city", point_id: V.point, performer: $("shName").value.trim(), stage: $("shStage").value || null, start_time: $("shStart").value, end_time: $("shEnd").value, days: readDays(), note: $("shNote").value || null, active: $("shActive").checked, updated_at: new Date().toISOString() };
      if (!row.performer) return $("shErr").textContent = "Add the dancer's name.";
      if (!row.start_time || !row.end_time || row.start_time === row.end_time) return $("shErr").textContent = "Set a start and end time.";
      if (!row.days.length) return $("shErr").textContent = "Pick at least one day.";
      const clash = V.schedule.find(o => o.id !== s.id && o.active && row.active && o.stage && o.stage === row.stage && o.days.some(d => row.days.includes(d)) && overlap(o, row));
      if (clash && !confirm(`${clash.performer} is already on that stage ${hm(clash.start_time)}–${hm(clash.end_time)} on one of those days. Save anyway?`)) return;
      const r = isNew ? await sb.from("city_ed_venue_schedule").insert(row) : await sb.from("city_ed_venue_schedule").update(row).eq("id", s.id);
      if (r.error) return $("shErr").textContent = r.error.message;
      closeModal(); toast("Schedule saved"); loadVenue();
    };
    $("shDel")?.addEventListener("click", async () => { if (!confirm(`Delete ${s.performer}'s set?`)) return; const { error } = await sb.from("city_ed_venue_schedule").delete().eq("id", s.id); if (error) return fail(error); closeModal(); loadVenue(); });
  }
  function overlap(a, b) {
    const r = x => { const s = toMin(x.start_time), e = toMin(x.end_time); return s < e ? [[s, e]] : [[s, 1440], [0, e]]; };
    return r(a).some(([s1, e1]) => r(b).some(([s2, e2]) => s1 < e2 && s2 < e1));
  }

  function editPlaylist(p) {
    const isNew = !p; p = p || { name: "", speakers: [], tracks: [], shuffle: false, volume: 0.8, days: [0, 1, 2, 3, 4, 5, 6], start_time: null, end_time: null, active: true };
    let order = [...p.tracks];
    const spk = speakersAll();
    const listHtml = () => order.map((id, i) => { const t = V.tracks.find(x => x.id === id); return `<div class="row between qitem" style="margin:4px 0"><span>${i + 1}. ${esc(t?.title || "Missing song")}</span><span class="row"><button class="small" data-up="${i}" ${i ? "" : "disabled"} aria-label="Move up">↑</button><button class="small" data-down="${i}" ${i < order.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button><button class="small danger" data-rm="${i}" aria-label="Remove">✕</button></span></div>`; }).join("") || `<p class="hint">No songs yet. Add some below.</p>`;
    modal(`<div class="row between"><h3>${isNew ? "New playlist" : "Edit playlist"}</h3><button class="small ghost" data-close>Close</button></div>
      <label>Name<input id="plName" value="${esc(p.name)}" placeholder="e.g. Main room, late night"></label>
      <h3 style="margin-top:12px">Songs</h3><div id="plList">${listHtml()}</div>
      <div class="row"><select id="plAdd">${V.tracks.map(t => `<option value="${t.id}">${esc(t.title)}</option>`).join("") || `<option value="">Upload songs first</option>`}</select><button class="small" id="plAddBtn" ${V.tracks.length ? "" : "disabled"}>Add song</button><button class="small ghost" id="plAddAll" ${V.tracks.length ? "" : "disabled"}>Add all</button></div>
      <h3 style="margin-top:12px">Speakers</h3>
      ${spk.length ? `<div class="days">${spk.map(s => `<label class="dchip"><input type="checkbox" data-spk="${s.id}" ${p.speakers.includes(s.id) ? "checked" : ""}><span>${esc(s.name)}${V.interiors.length > 1 ? ` · ${esc(s.level)}` : ""}</span></label>`).join("")}</div><p class="hint">None picked = every speaker.</p>` : `<p class="hint">No speakers on the interior map yet, so this plays through the whole building.</p>`}
      <div class="fields">
        <label>From (blank = all day)<input id="plStart" type="time" value="${hm(p.start_time)}"></label>
        <label>Until<input id="plEnd" type="time" value="${hm(p.end_time)}"></label>
        <label>Volume: <output id="plVolOut">${Math.round(p.volume * 100)}%</output><input id="plVol" type="range" min="0" max="1" step="0.05" value="${p.volume}"></label>
      </div>
      <label>Days</label>${dayPicker(p.days)}
      <div class="row"><label class="row"><input type="checkbox" id="plShuffle" style="width:auto;min-height:0" ${p.shuffle ? "checked" : ""}> Shuffle</label><label class="row"><input type="checkbox" id="plActive" style="width:auto;min-height:0" ${p.active ? "checked" : ""}> Active</label></div>
      <p class="err" id="plErr"></p>
      <div class="bar">${!isNew ? `<button class="danger" id="plDel">Delete</button>` : ""}<button class="primary" id="plSave">Save</button></div>`);
    const redraw = () => $("plList").innerHTML = listHtml();
    $("plList").onclick = e => { const d = e.target.dataset; if (d.up) { const i = +d.up; [order[i - 1], order[i]] = [order[i], order[i - 1]]; } else if (d.down) { const i = +d.down; [order[i + 1], order[i]] = [order[i], order[i + 1]]; } else if (d.rm) order.splice(+d.rm, 1); else return; redraw(); };
    $("plAddBtn").onclick = () => { const v = $("plAdd").value; if (v) { order.push(v); redraw(); } };
    $("plAddAll").onclick = () => { V.tracks.forEach(t => { if (!order.includes(t.id)) order.push(t.id); }); redraw(); };
    $("plVol").oninput = e => $("plVolOut").textContent = Math.round(e.target.value * 100) + "%";
    $("plSave").onclick = async () => {
      const st = $("plStart").value || null, en = $("plEnd").value || null;
      const row = { project_id: S.P || "sexxtopia-city", point_id: V.point, name: $("plName").value.trim(), tracks: order, speakers: [...document.querySelectorAll("[data-spk]:checked")].map(x => x.dataset.spk), shuffle: $("plShuffle").checked, active: $("plActive").checked, volume: +$("plVol").value, days: readDays(), start_time: st, end_time: en, updated_at: new Date().toISOString() };
      if (!row.name) return $("plErr").textContent = "Give the playlist a name.";
      if (!!st !== !!en) return $("plErr").textContent = "Set both times, or leave both blank for all day.";
      if (!row.days.length) return $("plErr").textContent = "Pick at least one day.";
      const r = isNew ? await sb.from("city_ed_venue_playlists").insert(row) : await sb.from("city_ed_venue_playlists").update(row).eq("id", p.id);
      if (r.error) return $("plErr").textContent = r.error.message;
      closeModal(); toast("Playlist saved"); loadVenue();
    };
    $("plDel")?.addEventListener("click", async () => { if (!confirm(`Delete playlist "${p.name}"? The songs stay in the library.`)) return; const { error } = await sb.from("city_ed_venue_playlists").delete().eq("id", p.id); if (error) return fail(error); closeModal(); loadVenue(); });
  }

  async function uploadTracks(files) {
    const box = $("vnTrackProg");
    for (const f of files) {
      const mime = mimeOf(f);
      if (!isAudio(mime)) { toast(`${f.name}: not an audio file`); continue; }
      if (f.size > maxBytes) { toast(`${f.name} is over 50 MB`); continue; }
      box.innerHTML = `<p class="hint">Uploading ${esc(f.name)}…</p>`;
      const dur = await new Promise(res => { const a = document.createElement("audio"), u = URL.createObjectURL(f); a.preload = "metadata"; a.onloadedmetadata = () => { res(isFinite(a.duration) ? a.duration : null); URL.revokeObjectURL(u); }; a.onerror = () => res(null); setTimeout(() => res(null), 5000); a.src = u; });
      const safe = f.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "song";
      const path = `venues/${V.point}/${Date.now()}-${safe}.${(f.name.split(".").pop() || "mp3").toLowerCase()}`;
      const up = await sb.storage.from(bucket).upload(path, f, { contentType: mime });
      if (up.error) { fail(up.error); continue; }
      const m = f.name.replace(/\.[^.]+$/, "").split(" - ");
      const { error } = await sb.from("city_ed_venue_tracks").insert({ project_id: S.P || "sexxtopia-city", point_id: V.point, title: (m[1] || m[0]).trim(), artist: m[1] ? m[0].trim() : null, storage_path: path, mime, size_bytes: f.size, duration_s: dur });
      if (error) { await sb.storage.from(bucket).remove([path]); fail(error); }
    }
    box.innerHTML = ""; toast("Songs added"); loadVenue();
  }

  async function renderOwners() {
    const { data, error } = await sb.rpc("city_ed_venue_owner_list", { p_point: V.point });
    if (error) return fail(error);
    const box = $("vnOwners"); if (!box) return;
    box.innerHTML = data.length ? `<table><tbody>${data.map(o => `<tr><td>${esc(o.email)}</td><td>${esc(new Date(o.added_at).toLocaleDateString())}</td><td><button class="small danger" data-rmown="${o.user_id}">Remove</button></td></tr>`).join("")}</tbody></table>` : `<p class="hint">No owners yet.</p>`;
  }

  document.addEventListener("click", async e => {
    if (!e.target.closest?.("#v-venue")) return;
    const d = e.target.dataset;
    if (e.target.id === "vnAddShift") editShift();
    else if (d.shift) editShift(V.schedule.find(s => s.id === d.shift));
    else if (e.target.id === "vnAddPl") editPlaylist();
    else if (d.pl) editPlaylist(V.playlists.find(p => p.id === d.pl));
    else if (d.play) { const t = V.tracks.find(x => x.id === d.play), a = $("vnAudio"); a.hidden = false; a.src = await signed(t.storage_path); a.play().catch(() => {}); }
    else if (d.deltrack) {
      const t = V.tracks.find(x => x.id === d.deltrack), used = V.playlists.filter(p => p.tracks.includes(t.id));
      if (!confirm(`Delete "${t.title}"?${used.length ? ` It will be removed from ${used.length} playlist${used.length === 1 ? "" : "s"}.` : ""}`)) return;
      for (const p of used) await sb.from("city_ed_venue_playlists").update({ tracks: p.tracks.filter(x => x !== t.id) }).eq("id", p.id);
      const { error } = await sb.from("city_ed_venue_tracks").delete().eq("id", t.id); if (error) return fail(error);
      await sb.storage.from(bucket).remove([t.storage_path]); loadVenue();
    } else if (d.rmown) { if (!confirm("Remove this venue owner?")) return; const { error } = await sb.rpc("city_ed_venue_owner_remove", { p_point: V.point, p_user: d.rmown }); if (error) return fail(error); renderOwners(); }
  });
  document.addEventListener("change", e => {
    if (e.target.id === "vnPoint") { V.point = e.target.value; loadVenue(); }
    else if (e.target.id === "vnTrackIn") { const f = [...e.target.files]; e.target.value = ""; if (f.length) uploadTracks(f); }
  });
  document.addEventListener("submit", async e => {
    if (e.target.id !== "vnOwnForm") return;
    e.preventDefault(); $("vnOwnErr").textContent = "";
    const { error } = await sb.rpc("city_ed_venue_owner_add", { p_point: V.point, p_email: $("vnOwnEmail").value });
    if (error) return $("vnOwnErr").textContent = error.message;
    $("vnOwnEmail").value = ""; renderOwners(); toast("Owner added");
  });

  return { openInteriors, openVenue, get dirty() { return I.dirty; } };
};
