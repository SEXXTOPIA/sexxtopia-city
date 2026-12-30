/* Cut & merge: a timeline of clips cut from library videos or files on this computer.
 * Exports are NEW library videos; originals are never changed. Encoding happens in the browser (Mediabunny + WebCodecs). */
window.makeStudio = function makeStudio(ctx) {
  const { $, esc, toast, fail } = ctx;
  const MB = window.Mediabunny;
  const MIN_CLIP = 0.1;
  const RATE = 48000;

  // clips: [{ id, src, in, out }]; sources are kept outside history (files can't be serialised)
  const T = { clips: [], sel: null, head: 0, playing: false, busy: false, abort: false, changed: false };
  const sources = new Map(); // key → { key, name, duration, videoId?, file?, url?, blob? }
  const history = window.makeHistory({
    read: () => ({ clips: T.clips, sel: T.sel }),
    write: s => { pause(); T.clips = s.clips; T.sel = s.sel; T.changed = true; T.head = Math.min(T.head, total()); render(); seek(T.head); },
    onChange: () => syncButtons()
  });

  const total = () => T.clips.reduce((n, c) => n + c.out - c.in, 0);
  const startOf = id => { let n = 0; for (const c of T.clips) { if (c.id === id) return n; n += c.out - c.in; } return 0; };
  function at(t) { // timeline time → { clip, local (seconds in the source) }
    let n = 0;
    for (let i = 0; i < T.clips.length; i++) {
      const c = T.clips[i], len = c.out - c.in;
      if (t < n + len || i === T.clips.length - 1) return { clip: c, i, local: Math.min(c.out, c.in + Math.max(0, t - n)) };
      n += len;
    }
    return null;
  }
  const clock = s => { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(2).padStart(5, "0")}`; };

  function change(fn, key) {
    if (T.busy) return;
    pause(); history.record(key); fn(); T.changed = true;
    T.head = Math.max(0, Math.min(T.head, total()));
    render(); seek(T.head);
  }

  /* ---------- adding sources ---------- */
  async function sourceUrl(s) {
    if (s.file) return s.url || (s.url = URL.createObjectURL(s.file));
    return ctx.signed(ctx.videoById(s.videoId).storage_path);
  }
  async function sourceBlob(s) {
    if (s.file) return s.file;
    if (!s.blob) { const r = await fetch(await sourceUrl(s)); if (!r.ok) throw new Error(`Couldn't download "${s.name}" (${r.status})`); s.blob = await r.blob(); }
    return s.blob;
  }
  async function readDuration(blob) {
    const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
    try {
      const v = await input.getPrimaryVideoTrack();
      if (!v) throw new Error("no video track");
      if (!(await v.canDecode())) throw new Error("this browser can't read that video format");
      return await v.computeDuration();
    } finally { input.dispose(); }
  }
  function addClip(key) {
    const s = sources.get(key);
    change(() => { const c = { id: ctx.uid(), src: key, in: 0, out: s.duration }; T.clips.push(c); T.sel = c.id; });
  }
  async function addVideo(videoId) {
    const v = ctx.videoById(videoId); if (!v) return;
    const key = "lib:" + videoId;
    try {
      if (!sources.has(key)) {
        const s = { key, videoId, name: v.title };
        status("Opening " + v.title + "…");
        s.duration = await readDuration(await sourceBlob(s));
        sources.set(key, s);
      }
      addClip(key); status("");
    } catch (e) { status(""); fail(e); }
  }
  async function addFiles(files) {
    for (const file of files) {
      try {
        const s = { key: "file:" + ctx.uid(), file, name: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ") };
        status("Opening " + file.name + "…");
        s.duration = await readDuration(file);
        sources.set(s.key, s); addClip(s.key); status("");
      } catch (e) { status(""); toast(`${file.name}: ${e.message || e}`, 6000); }
    }
  }

  /* ---------- edits ---------- */
  function split() {
    const p = at(T.head);
    if (!p || p.local - p.clip.in < MIN_CLIP || p.clip.out - p.local < MIN_CLIP) return toast("Move the playhead inside a clip, then split.");
    change(() => {
      const right = { id: ctx.uid(), src: p.clip.src, in: p.local, out: p.clip.out };
      T.clips[p.i] = { ...p.clip, out: p.local };
      T.clips.splice(p.i + 1, 0, right); T.sel = right.id;
    });
  }
  const selIndex = () => T.clips.findIndex(c => c.id === T.sel);
  function remove() { const i = selIndex(); if (i < 0) return; change(() => { T.clips.splice(i, 1); T.sel = (T.clips[i] || T.clips[i - 1])?.id || null; }); }
  function move(dir) { const i = selIndex(), j = i + dir; if (i < 0 || j < 0 || j >= T.clips.length) return; change(() => { [T.clips[i], T.clips[j]] = [T.clips[j], T.clips[i]]; }); }
  function duplicate() { const i = selIndex(); if (i < 0) return; change(() => { const c = { ...T.clips[i], id: ctx.uid() }; T.clips.splice(i + 1, 0, c); T.sel = c.id; }); }
  function trim(edge, value) {
    const i = selIndex(); if (i < 0) return;
    const c = T.clips[i], max = sources.get(c.src).duration;
    const v = edge === "in" ? Math.max(0, Math.min(value, c.out - MIN_CLIP)) : Math.min(max, Math.max(value, c.in + MIN_CLIP));
    if (!isFinite(v) || v === c[edge]) return render();
    change(() => { T.clips[i] = { ...c, [edge]: v }; });
  }
  function trimToHead(edge) {
    const p = at(T.head);
    if (!p || p.clip.id !== T.sel) return toast("Move the playhead inside the selected clip first.");
    trim(edge, p.local);
  }
  function reset() { if (!T.clips.length) return; change(() => { T.clips = []; T.sel = null; }); }

  /* ---------- preview player ---------- */
  const vid = $("stVideo");
  let loaded = null, raf = 0, token = 0;
  async function load(clip, local) {
    const mine = ++token, s = sources.get(clip.src);
    if (loaded !== s.key) {
      const url = await sourceUrl(s); if (mine !== token) return false;
      vid.src = url; loaded = s.key;
      await new Promise(res => { vid.onloadedmetadata = res; vid.onerror = res; });
    }
    if (mine !== token) return false;
    vid.currentTime = local; return true;
  }
  let playing = null; // index of the clip being played
  async function seek(t) {
    T.head = Math.max(0, Math.min(t, total())); paintHead();
    const p = at(T.head);
    if (!p) { token++; vid.removeAttribute("src"); vid.load(); loaded = null; return; }
    playing = p.i;
    try { await load(p.clip, p.local); } catch (e) { fail(e); }
  }
  async function play() {
    if (!T.clips.length || T.busy) return;
    if (T.head >= total() - 0.05) T.head = 0;
    T.playing = true; syncButtons();
    await seek(T.head);
    if (!T.playing) return;
    vid.play().catch(() => pause());
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function pause() { T.playing = false; cancelAnimationFrame(raf); vid.pause(); syncButtons(); }
  async function frame() {
    if (!T.playing) return;
    const c = T.clips[playing];
    if (!c) return pause();
    if (!vid.seeking) {
      T.head = startOf(c.id) + Math.max(0, Math.min(vid.currentTime, c.out) - c.in); paintHead();
      if (vid.currentTime >= c.out - 0.02 || vid.ended) {
        const next = T.clips[playing + 1];
        if (!next) { T.head = total(); paintHead(); return pause(); }
        playing++; vid.pause();
        if (!(await load(next, next.in)) || !T.playing) return;
        vid.play().catch(() => pause());
      }
    }
    raf = requestAnimationFrame(frame);
  }

  /* ---------- drawing the screen ---------- */
  function status(msg) { $("stStatus").textContent = msg; }
  function paintHead() {
    const all = total();
    $("stHead").style.left = (all ? T.head / all * 100 : 0) + "%";
    $("stHead").hidden = !all;
    $("stTime").textContent = `${clock(T.head)} / ${clock(all)}`;
    const sc = $("stScrub"); sc.max = all.toFixed(2); sc.value = T.head; sc.setAttribute("aria-valuetext", clock(T.head));
  }
  function syncButtons() {
    const has = T.clips.length > 0, i = selIndex(), off = T.busy;
    const set = (id, disabled) => { $(id).disabled = off || disabled; };
    set("stUndo", !history.undos); set("stRedo", !history.redos);
    $("stUndo").textContent = `↶ Undo${history.undos ? ` (${history.undos})` : ""}`;
    $("stRedo").textContent = `Redo ↷${history.redos ? ` (${history.redos})` : ""}`;
    set("stPlay", !has); set("stSplit", !has); set("stDel", i < 0); set("stDup", i < 0);
    set("stLeft", i <= 0); set("stRight", i < 0 || i >= T.clips.length - 1);
    set("stClear", !has); set("stMerge", !has || !ctx.canEdit()); set("stParts", T.clips.length < 2 || !ctx.canEdit());
    $("stPlay").textContent = T.playing ? "❚❚ Pause" : "▶ Play";
  }
  function render() {
    const all = total();
    $("stTrack").innerHTML = T.clips.map((c, i) => `<button class="clip${c.id === T.sel ? " on" : ""}" draggable="true" data-clip="${c.id}" style="flex:${Math.max(c.out - c.in, all * 0.04)} 1 0" aria-pressed="${c.id === T.sel}" aria-label="Clip ${i + 1}, ${esc(sources.get(c.src).name)}, ${clock(c.out - c.in)}"><b>${i + 1}</b><span>${esc(sources.get(c.src).name)}</span><small>${clock(c.out - c.in)}</small></button>`).join("");
    $("stEmpty").hidden = !!T.clips.length;
    const c = T.clips[selIndex()];
    $("stTrim").innerHTML = !c ? "" : `<label>Starts at (seconds into the source)<input type="number" step="0.05" min="0" data-edge="in" value="${c.in.toFixed(2)}"></label>
      <button data-set="in">Start here [I]</button>
      <label>Ends at (seconds)<input type="number" step="0.05" min="0" data-edge="out" value="${c.out.toFixed(2)}"></label>
      <button data-set="out">End here [O]</button>`;
    $("stPick").innerHTML = `<option value="">Add from library…</option>` + ctx.videos().map(v => `<option value="${esc(v.id)}">${esc(v.title)} · ${ctx.fmtDur(v.duration_s)}</option>`).join("");
    paintHead(); syncButtons();
  }

  /* ---------- export ---------- */
  async function encodeClips(clips, onPct) {
    const length = clips.reduce((n, c) => n + c.out - c.in, 0);
    const inputs = [];
    let output;
    try {
      const open = [];
      for (const c of clips) {
        const input = new MB.Input({ source: new MB.BlobSource(await sourceBlob(sources.get(c.src))), formats: MB.ALL_FORMATS });
        inputs.push(input);
        const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
        if (audio && !(await audio.canDecode())) throw new Error(`This browser can't read the sound in "${sources.get(c.src).name}".`);
        open.push({ c, video, audio });
      }
      // Frame size follows the first clip (long edge capped at 1920); others are fitted with black bars.
      let w = await open[0].video.getDisplayWidth(), h = await open[0].video.getDisplayHeight();
      const fit = Math.min(1, 1920 / Math.max(w, h)); w = Math.round(w * fit / 2) * 2; h = Math.round(h * fit / 2) * 2;
      const anyAudio = open.some(o => o.audio);
      // Aim under the 50 MB upload cap.
      const budget = Math.floor(44 * 1024 * 1024 * 8 / length) - (anyAudio ? 160000 : 0);
      const bitrate = Math.min(8_000_000, budget);
      if (bitrate < 300_000) throw new Error("That's too long to fit under 50 MB. Export it in shorter parts.");

      let format = new MB.Mp4OutputFormat({ fastStart: "in-memory" }), ext = "mp4", mime = "video/mp4";
      let vcodec = await MB.getFirstEncodableVideoCodec(["avc"], { width: w, height: h, bitrate });
      let acodec = anyAudio ? await MB.getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 2, sampleRate: RATE, bitrate: 128000 }) : null;
      if (!vcodec) {
        format = new MB.WebMOutputFormat(); ext = "webm"; mime = "video/webm";
        vcodec = await MB.getFirstEncodableVideoCodec(["vp9", "vp8"], { width: w, height: h, bitrate });
        if (anyAudio) acodec = await MB.getFirstEncodableAudioCodec(["opus"], { numberOfChannels: 2, sampleRate: RATE, bitrate: 128000 });
      }
      if (!vcodec || (anyAudio && !acodec)) throw new Error("This browser can't save video. Use a current Chrome or Edge.");

      const target = new MB.BufferTarget();
      output = new MB.Output({ format, target });
      const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
      const g = canvas.getContext("2d", { alpha: false });
      const vsrc = new MB.CanvasSource(canvas, { codec: vcodec, bitrate });
      output.addVideoTrack(vsrc);
      const asrc = anyAudio ? new MB.AudioBufferSource({ codec: acodec, bitrate: 128000 }) : null;
      if (asrc) output.addAudioTrack(asrc);
      await output.start();

      let offset = 0;
      for (const { c, video, audio } of open) {
        const len = c.out - c.in;
        // Sound for this clip, resampled to one format and padded with silence so it stays in sync.
        if (asrc) {
          const mix = new OfflineAudioContext(2, Math.max(1, Math.round(len * RATE)), RATE);
          if (audio) for await (const { buffer, timestamp } of new MB.AudioBufferSink(audio).buffers(c.in, c.out)) {
            const node = mix.createBufferSource(); node.buffer = buffer; node.connect(mix.destination);
            const when = timestamp - c.in;
            node.start(Math.max(0, when), Math.max(0, -when));
          }
          await asrc.add(await mix.startRendering());
        }
        for await (const sample of new MB.VideoSampleSink(video).samples(c.in, c.out)) {
          try {
            if (T.abort) throw new Error("cancelled");
            const from = Math.max(sample.timestamp, c.in), to = Math.min(sample.timestamp + sample.duration, c.out);
            if (sample.timestamp >= c.out || to - from <= 0.0005) continue;
            g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
            const k = Math.min(w / sample.displayWidth, h / sample.displayHeight), dw = sample.displayWidth * k, dh = sample.displayHeight * k;
            sample.draw(g, (w - dw) / 2, (h - dh) / 2, dw, dh);
            await vsrc.add(offset + from - c.in, to - from);
            onPct(Math.min(99, Math.round((offset + from - c.in) / length * 100)));
          } finally { sample.close(); }
        }
        offset += len;
      }
      await output.finalize();
      return { blob: new Blob([target.buffer], { type: mime }), ext, mime, duration: length };
    } catch (e) {
      if (output && output.state !== "finalized") await output.cancel().catch(() => {});
      throw e;
    } finally { inputs.forEach(i => i.dispose()); }
  }

  async function save(parts) {
    if (!ctx.canEdit()) return toast("Your account can view but not upload.");
    const title = $("stTitle").value.trim();
    if (!title) { $("stTitle").focus(); return toast("Give the new video a title first."); }
    const jobs = parts ? T.clips.map((c, i) => ({ clips: [c], title: `${title} · part ${i + 1}` })) : [{ clips: [...T.clips], title }];
    pause(); T.busy = true; T.abort = false; syncButtons(); $("stCancel").hidden = false;
    let done = 0;
    try {
      for (const [n, job] of jobs.entries()) {
        const label = jobs.length > 1 ? `Part ${n + 1} of ${jobs.length}` : "Video";
        const out = await encodeClips(job.clips, pct => { status(`${label}: building… ${pct}%`); $("stProg").style.width = pct + "%"; });
        if (out.blob.size > ctx.maxBytes) throw new Error(`${label} came out at ${ctx.fmtSize(out.blob.size)}, over the 50 MB cap. Split it into shorter parts.`);
        if (T.abort) throw new Error("cancelled");
        status(`${label}: uploading…`);
        const first = sources.get(job.clips[0].src);
        await ctx.addToLibrary(out, job.title, first.videoId ? ctx.videoById(first.videoId) : null,
          "Cut & merge from: " + job.clips.map(c => `${sources.get(c.src).name} (${c.in.toFixed(2)}–${c.out.toFixed(2)}s)`).join(" + "),
          pct => { status(`${label}: uploading… ${pct}%`); $("stProg").style.width = pct + "%"; });
        done++;
      }
      T.changed = false;
      status(`Saved ${done} new video${done === 1 ? "" : "s"} to the library. The originals are unchanged.`);
      toast("Saved to Videos");
    } catch (e) {
      const saved = done ? ` ${done} part(s) were already saved.` : "";
      if (e.message === "cancelled") status("Cancelled." + saved);
      else { status((e.message || String(e)) + saved); console.error(e); }
    } finally { T.busy = false; $("stCancel").hidden = true; $("stProg").style.width = "0"; syncButtons(); }
  }

  /* ---------- wiring ---------- */
  $("stPick").addEventListener("change", e => { const id = e.target.value; e.target.value = ""; if (id) addVideo(id); });
  $("stFileBtn").addEventListener("click", () => $("stFile").click());
  $("stFile").addEventListener("change", e => { addFiles([...e.target.files]); e.target.value = ""; });
  $("stPlay").addEventListener("click", () => T.playing ? pause() : play());
  $("stSplit").addEventListener("click", split);
  $("stDel").addEventListener("click", remove);
  $("stDup").addEventListener("click", duplicate);
  $("stLeft").addEventListener("click", () => move(-1));
  $("stRight").addEventListener("click", () => move(1));
  $("stClear").addEventListener("click", reset);
  $("stUndo").addEventListener("click", () => history.undo());
  $("stRedo").addEventListener("click", () => history.redo());
  $("stMerge").addEventListener("click", () => save(false));
  $("stParts").addEventListener("click", () => save(true));
  $("stCancel").addEventListener("click", () => { T.abort = true; status("Cancelling…"); });
  $("stScrub").addEventListener("input", e => { pause(); seek(+e.target.value); });
  $("stTrim").addEventListener("change", e => { if (e.target.dataset.edge) trim(e.target.dataset.edge, parseFloat(e.target.value)); });
  $("stTrim").addEventListener("click", e => { if (e.target.dataset.set) trimToHead(e.target.dataset.set); });
  const track = $("stTrack");
  track.addEventListener("click", e => {
    const b = e.target.closest("[data-clip]"); if (!b || T.busy) return;
    pause(); T.sel = b.dataset.clip;
    const r = b.getBoundingClientRect(), c = T.clips[selIndex()];
    const f = e.detail ? Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width)) : 0; // keyboard → clip start
    const t = startOf(c.id) + f * (c.out - c.in);
    render(); seek(t);
    track.querySelector(`[data-clip="${T.sel}"]`)?.focus();
  });
  let dragged = null;
  track.addEventListener("dragstart", e => { dragged = e.target.closest("[data-clip]")?.dataset.clip; e.dataTransfer.setData("text/plain", dragged); });
  track.addEventListener("dragover", e => { if (dragged) e.preventDefault(); });
  track.addEventListener("dragend", () => { dragged = null; });
  track.addEventListener("drop", e => {
    e.preventDefault();
    const over = e.target.closest("[data-clip]")?.dataset.clip;
    if (!dragged || !over || over === dragged) return;
    const from = T.clips.findIndex(c => c.id === dragged), to = T.clips.findIndex(c => c.id === over);
    change(() => { const [c] = T.clips.splice(from, 1); T.clips.splice(to, 0, c); T.sel = c.id; });
    dragged = null;
  });

  return {
    open() { render(); seek(T.head); },
    leave: pause,
    addVideo,
    get dirty() { return T.busy || (T.changed && T.clips.length > 0); },
    history,
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase(), onButton = e.target.closest?.("button");
      if (k === " " && !onButton) { e.preventDefault(); T.playing ? pause() : play(); }
      else if (k === "s") split();
      else if (k === "i") trimToHead("in");
      else if (k === "o") trimToHead("out");
      else if (k === "delete" || k === "backspace") { e.preventDefault(); remove(); }
      else if (k === "arrowleft" || k === "arrowright") { e.preventDefault(); pause(); seek(T.head + (k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30)); }
    }
  };
};
