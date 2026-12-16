// 1-Click Resizer — Premiere DOM layer.
//
// ┌─ PROBE FINDINGS (from diagnostic.jsx, probe v1 2026-07-16) ─────────────┐
// │ POSITION_UNITS       = "normalized"   // Position prints as 0.5,0.5      │
// │ Motion component: find by displayName === "Motion" (was index 1; Opacity │
// │   was index 0 — locate by name, do NOT hardcode the index)              │
// │ Position property: displayName === "Position" ([x,y] normalized)        │
// │ Scale property:    displayName === "Scale"    (percent; Uniform Scale on)│
// │ BIN PLACEMENT: clone() drops the copy at the project ROOT — the panel     │
// │   routes it to Timeline/<Platform>/[vN/]<22x|v22> (created when missing,  │
// │   see RSZ_routeBin) or, failing that, the source's own bin, then moves it │
// │   via projectItem.moveBin(bin).                                            │
// │ DUPLICATE_METHOD   = "clone"  // activeSequence.clone() is a function;   │
// │   qe.duplicate() and createClone() are undefined. clone() does not       │
// │   return the new sequence → diff app.project.sequences IDs to find it.   │
// │ app.project.activeSequence is assignable (settable).                     │
// │ NATIVE_SIZE = UNAVAILABLE  // getXMPMetadata() exposes stDim:w/h for only │
// │   SOME clips (a few .mp4/.mov); most .mp4, ALL .png, .aep, .aegraphic     │
// │   return no dimensions. Coverage-by-native-size is therefore infeasible.  │
// │ REPOSITION MODEL (native-size-free): overlay SCALE is never touched.      │
// │   • Logo (name matches isLogoName): left exactly as-is (hand-placed).      │
// │   • Text/graphic/MOGRT: snap Y to the target ratio's guide line (keep X).  │
// │   • Background track (default V1): SCALE LEFT UNTOUCHED — native size is    │
// │     unreadable so any auto-scale would over-scale; keeping the editor's     │
// │     scale keeps 9:16-source footage filling 9:16. Others left untouched.    │
// │ NOTE: v1 operates on the fixed Motion effect only (find component by      │
// │   displayName "Motion"; props by displayName "Scale"/"Position").         │
// └────────────────────────────────────────────────────────────────────────┘

#include "resize-core.jsx"

// ---- small DOM helpers -----------------------------------------------------

function RSZ_findComponent(clip, name) {
  for (var c = 0; c < clip.components.numItems; c++) {
    if (clip.components[c].displayName === name) { return clip.components[c]; }
  }
  return null;
}

function RSZ_findProp(comp, name) {
  for (var p = 0; p < comp.properties.numItems; p++) {
    if (comp.properties[p].displayName === name) { return comp.properties[p]; }
  }
  return null;
}

// A clip is a graphic (Essential Graphics: MOGRT, template, or a Type-tool text
// layer). Their component naming differs per flavour, so check three independent
// signals — matching only on "Graphic" silently missed every Type-tool text clip:
//   • MOGRT / template graphics expose a component whose name contains "Graphic".
//   • A Type-tool text clip names that component after the TEXT ITSELF. Proven
//     from a real sequence exported as FCP7 XML: the clip carries exactly
//     "Basic Motion" + "Vector Motion" + <effectid>GraphicAndType</effectid>
//     whose <name> is the caption text ("For my full-busted ladies out there").
//     Nothing there contains "Graphic", so "Vector Motion" is the stable marker —
//     only Essential Graphics clips carry it.
//   • getMGTComponent() is truthy for both flavours (earlier DOM probe).
// Such clips are never scaled; they only get their guide Y applied.
function RSZ_isGraphicClip(clip) {
  try {
    if (typeof clip.getMGTComponent === "function" && clip.getMGTComponent()) { return true; }
  } catch (e) {}
  for (var c = 0; c < clip.components.numItems; c++) {
    var dn = clip.components[c].displayName;
    if (!dn) { continue; }
    if (dn.indexOf("Graphic") !== -1) { return true; }
    if (dn === "Vector Motion") { return true; }
  }
  return false;
}

// Minimal JSON string escaper. ExtendScript (ES3) has no reliable JSON global,
// so payloads are built by hand; only string values need escaping. Sequence
// names may contain quotes/backslashes; control chars are replaced with space.
function RSZ_esc(s) {
  s = String(s);
  var out = "";
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    var code = s.charCodeAt(i);
    if (ch === '"') { out += '\\"'; }
    else if (ch === '\\') { out += '\\\\'; }
    else if (code < 32) { out += " "; }
    else { out += ch; }
  }
  return out;
}

// ---- source selection -------------------------------------------------------

// Resolve a Sequence object from a Project-panel projectItem (a sequence need
// not be open to be cloned). Match by the sequence's own projectItem node id
// when available; fall back to name.
function RSZ_seqFromProjectItem(item) {
  if (!item) { return null; }
  var seqs = app.project.sequences;
  var i, s;
  for (i = 0; i < seqs.numSequences; i++) {
    s = seqs[i];
    try {
      if (s.projectItem && item.nodeId && s.projectItem.nodeId === item.nodeId) { return s; }
    } catch (e) {}
  }
  for (i = 0; i < seqs.numSequences; i++) {           // fallback: by name
    if (seqs[i].name === item.name) { return seqs[i]; }
  }
  return null;
}

function RSZ_isSequenceItem(item) {
  try { return !!(item && typeof item.isSequence === "function" && item.isSequence()); }
  catch (e) { return false; }
}

// EVERY sequence selected in the Project panel (batch resize), in selection
// order and de-duplicated by sequenceID. Falls back to the open/active sequence
// when nothing usable is selected. Returns { seqs: [...], from }.
function RSZ_resolveSources() {
  var out = [];
  var seen = {};
  try {
    if (typeof app.getCurrentProjectViewSelection === "function") {
      var sel = app.getCurrentProjectViewSelection();
      if (sel && sel.length) {
        for (var i = 0; i < sel.length; i++) {
          if (!RSZ_isSequenceItem(sel[i])) { continue; }
          var s = RSZ_seqFromProjectItem(sel[i]);
          if (!s) { continue; }
          var id = s.sequenceID;
          if (id && seen[id]) { continue; }
          if (id) { seen[id] = true; }
          out.push(s);
        }
      }
    }
  } catch (e) {}
  if (out.length) { return { seqs: out, from: "selection" }; }
  var a = app.project.activeSequence;
  return a ? { seqs: [a], from: "active" } : { seqs: [], from: "none" };
}

// Diagnostics for when no source can be found — surfaced to the panel so a
// single failed run tells us exactly which API is missing.
function RSZ_sourceDiag() {
  var hasSelApi = (typeof app.getCurrentProjectViewSelection === "function");
  var selCount = -1, seqSel = 0;
  try {
    if (hasSelApi) {
      var sel = app.getCurrentProjectViewSelection();
      selCount = sel ? sel.length : 0;
      for (var i = 0; i < selCount; i++) { if (RSZ_isSequenceItem(sel[i])) { seqSel++; } }
    }
  } catch (e) {}
  return '"selApi":' + (hasSelApi ? 'true' : 'false')
       + ',"selCount":' + selCount + ',"seqSelected":' + seqSel
       + ',"hasActive":' + (app.project.activeSequence ? 'true' : 'false');
}

// ---- sequence info ---------------------------------------------------------

function RSZ_seqGeom(seq) {
  var st = seq.getSettings();
  return { w: st.videoFrameWidth, h: st.videoFrameHeight };
}

// How many sources to measure for `ratios` on each poll. Reading getSettings()
// per sequence 3×/second is fine for a normal selection; past this we skip the
// survey (the panel just shows every chip) rather than tax a huge selection.
var RSZ_RATIO_SURVEY_CAP = 20;

// Internal: the live objects + geometry of the FIRST source (not for
// evalScript). `count` is how many sequences a run would process; `ratios` is
// the distinct set of source ratios, which lets the panel hide a size chip that
// every selected sequence already is.
function RSZ_activeInfoObj() {
  var r = RSZ_resolveSources();
  if (!r.seqs.length) { return null; }
  var seq = r.seqs[0];
  var g = RSZ_seqGeom(seq);

  var ratios = [], seen = {};
  if (r.seqs.length <= RSZ_RATIO_SURVEY_CAP) {
    for (var i = 0; i < r.seqs.length; i++) {
      var rr;
      try { var gg = RSZ_seqGeom(r.seqs[i]); rr = RSZ.detectRatio(gg.w, gg.h); }
      catch (e) { rr = null; }
      if (rr && !seen[rr]) { seen[rr] = true; ratios.push(rr); }
    }
  }

  return { seq: seq, from: r.from, name: seq.name, width: g.w, height: g.h,
           ratio: RSZ.detectRatio(g.w, g.h), label: RSZ.describeRatio(g.w, g.h),
           count: r.seqs.length, ratios: ratios };
}

// Public (evalScript): JSON string for the panel. detectRatio is the single
// source of truth for the ratio label; the panel only displays it. `count` lets
// the panel say "3 sequence đã chọn" before the user commits to a batch.
function RSZ_activeSequenceInfo() {
  var o = RSZ_activeInfoObj();
  if (!o) { return "null"; }
  var rl = [];
  for (var i = 0; i < o.ratios.length; i++) { rl.push('"' + o.ratios[i] + '"'); }
  return '{"name":"' + RSZ_esc(o.name) + '","width":' + o.width
       + ',"height":' + o.height + ',"from":"' + o.from + '"'
       + ',"count":' + o.count + ',"ratios":[' + rl.join(",") + ']'
       + ',"label":' + (o.label ? ('"' + RSZ_esc(o.label) + '"') : 'null')
       + ',"ratio":' + (o.ratio ? ('"' + o.ratio + '"') : 'null') + '}';
}

// ---- duplication -----------------------------------------------------------

function RSZ_sequenceIdSet() {
  var ids = {};
  var seqs = app.project.sequences;
  for (var i = 0; i < seqs.numSequences; i++) { ids[seqs[i].sequenceID] = true; }
  return ids;
}

// clone() does not return the new sequence, so find it by diffing sequence IDs.
function RSZ_duplicateSequence(sourceSeq) {
  var before = RSZ_sequenceIdSet();
  sourceSeq.clone();
  var seqs = app.project.sequences;
  for (var i = 0; i < seqs.numSequences; i++) {
    if (!before[seqs[i].sequenceID]) { return seqs[i]; }
  }
  return null;
}

// ---- bin placement ---------------------------------------------------------

// A ProjectItem is a bin when its type says so (ProjectItemType.BIN === 2 —
// referenced numerically because the enum isn't always defined in this host).
function RSZ_isBin(item) {
  try { return item && item.type === 2; } catch (e) { return false; }
}

// Bins from the top level down to the one directly holding `item` (root
// excluded). [] when the item sits at the root or can't be found.
function RSZ_binPath(item) {
  var targetId;
  try { targetId = item.nodeId; } catch (e) { return []; }
  if (!targetId) { return []; }
  function walk(bin, trail) {
    var kids;
    try { kids = bin.children; } catch (e) { return null; }
    if (!kids) { return null; }
    for (var i = 0; i < kids.numItems; i++) {
      var child = kids[i];
      try { if (child.nodeId === targetId) { return trail; } } catch (e1) {}
      if (RSZ_isBin(child)) {
        var hit = walk(child, trail.concat([child]));
        if (hit) { return hit; }
      }
    }
    return null;
  }
  return walk(app.project.rootItem, []) || [];
}

function RSZ_childBins(bin) {
  var out = [], kids;
  try { kids = bin.children; } catch (e) { return out; }
  if (!kids) { return out; }
  for (var i = 0; i < kids.numItems; i++) { if (RSZ_isBin(kids[i])) { out.push(kids[i]); } }
  return out;
}

// Plain {name, item, kids} snapshot of a bin subtree for RSZ.planVersionBin.
function RSZ_binTree(bin, depth) {
  var node = { name: String(bin.name), item: bin, kids: [] };
  if (depth > 0) {
    var kids = RSZ_childBins(bin);
    for (var i = 0; i < kids.length; i++) { node.kids.push(RSZ_binTree(kids[i], depth - 1)); }
  }
  return node;
}

// The child bin of `parent` called `name` — created when missing. createBin()
// is documented to return the new bin, but look it up by name as a fallback.
function RSZ_ensureChildBin(parent, name) {
  var kids = RSZ_childBins(parent), i;
  for (i = 0; i < kids.length; i++) { if (String(kids[i].name) === name) { return kids[i]; } }
  var made = null;
  try { made = parent.createBin(name); } catch (e) { return null; }
  if (made && RSZ_isBin(made)) { return made; }
  kids = RSZ_childBins(parent);
  for (i = 0; i < kids.length; i++) { if (String(kids[i].name) === name) { return kids[i]; } }
  return null;
}

// Where a variant of `job` belongs:  Timeline/<Platform>/[vN/]<22x | v22>.
// Returns { bin, path } or null — null means "keep the old behaviour" (the
// source's own bin): no version in the name, or no Timeline/Sequence bin.
// APP without a version goes straight into the Applovin bin, unless the source
// already lives somewhere inside it (e.g. Applovin/vs2).
// `cache` (per run) stops a batch of 22.0/22.1/22.2 from planning — or
// creating — the same bin three times.
function RSZ_routeBin(job, platform, cache) {
  var n = RSZ.versionOf(job.name);
  var root = null, i;
  if (n === null) {
    if (platform !== "APP") { return null; }
    for (i = 0; i < job.path.length; i++) {
      if (RSZ.isPlatformBinName(job.path[i].name, platform)) { return null; }
    }
  }
  for (i = 0; i < job.path.length; i++) {                 // nearest ancestor first
    if (RSZ.isRootBinName(job.path[i].name)) { root = job.path[i]; break; }
  }
  if (!root) {
    var top = RSZ_childBins(app.project.rootItem);
    for (i = 0; i < top.length; i++) { if (RSZ.isRootBinName(top[i].name)) { root = top[i]; break; } }
  }
  if (!root) { return null; }

  var key = String(root.nodeId) + "|" + platform + "|" + n;
  if (cache[key] !== undefined) { return cache[key]; }

  var plat = null, kids = RSZ_childBins(root);
  for (i = 0; i < kids.length; i++) { if (RSZ.isPlatformBinName(kids[i].name, platform)) { plat = kids[i]; break; } }
  var sibNames = [];
  for (i = 0; i < kids.length; i++) { sibNames.push(String(kids[i].name)); }
  var platName = plat ? String(plat.name) : RSZ.platformBinName(platform, sibNames);
  if (!plat) { plat = RSZ_ensureChildBin(root, platName); }
  if (!plat) { cache[key] = null; return null; }

  var bin = plat, plan = null;
  if (n !== null) {
    plan = RSZ.planVersionBin(RSZ_binTree(plat, 4), n);
    bin = plan.existing ? plan.existing.item : RSZ_ensureChildBin(plan.home.item, plan.name);
  }
  if (!bin) { cache[key] = null; return null; }

  // Readable path for the panel: Timeline/Facebook/v3/22x.
  var segs = [], hop = RSZ_binPath(bin);
  for (i = 0; i < hop.length; i++) { segs.push(String(hop[i].name)); }
  segs.push(String(bin.name));
  var hit = { bin: bin, path: segs.join("/"), created: !!(plan && !plan.existing) };
  cache[key] = hit;
  return hit;
}

// Best effort: make the destination bin the Project panel's current bin so the
// editor can see where the new sequences went. ProjectItem.select() is the only
// hook the API offers; whether it also expands the tree depends on the host.
function RSZ_revealBin(bin) {
  try { if (bin && typeof bin.select === "function") { bin.select(); return true; } } catch (e) {}
  return false;
}

// Panel row click: select the bin with this nodeId. A batch can land in several
// bins but only one can be selected at a time, so each output row offers its own.
function RSZ_revealBinById(id) {
  function walk(bin) {
    var kids = RSZ_childBins(bin);
    for (var i = 0; i < kids.length; i++) {
      try { if (String(kids[i].nodeId) === String(id)) { return kids[i]; } } catch (e) {}
      var hit = walk(kids[i]);
      if (hit) { return hit; }
    }
    return null;
  }
  var b = walk(app.project.rootItem);
  return (b && RSZ_revealBin(b)) ? "ok" : "missing";
}

// Panel row click: show THIS new sequence — open it in the Timeline and select
// it in the Project panel. select() on a sequence item is best effort (the API
// only guarantees it for bins); opening the sequence always works.
function RSZ_revealSequence(id) {
  var seqs = app.project.sequences, seq = null;
  for (var i = 0; i < seqs.numSequences; i++) {
    if (String(seqs[i].sequenceID) === String(id)) { seq = seqs[i]; break; }
  }
  if (!seq) { return "missing"; }
  RSZ_makeActive(seq);
  try { if (seq.projectItem && typeof seq.projectItem.select === "function") { seq.projectItem.select(); } } catch (e) {}
  return "ok";
}

// Move a sequence's ProjectItem into `bin`. No-op (false) when there is no bin
// to move into or the host lacks moveBin. Returns true only if it moved.
function RSZ_moveSeqToBin(seq, bin) {
  if (!seq || !bin) { return false; }
  try {
    var pi = seq.projectItem;
    if (!pi || typeof pi.moveBin !== "function") { return false; }
    pi.moveBin(bin);
    return true;
  } catch (e) { return false; }
}

// Sets the frame size and verifies it actually took effect (some hosts can
// silently ignore setSettings fields). Returns false on mismatch so the caller
// can report FRAME_SIZE_FAILED instead of pretending the resize happened.
function RSZ_setFrameSize(seq, w, h) {
  if (!seq) { return false; }
  var st = seq.getSettings();
  st.videoFrameWidth = w;
  st.videoFrameHeight = h;
  seq.setSettings(st);
  var chk = seq.getSettings();
  return (chk.videoFrameWidth === w && chk.videoFrameHeight === h);
}

function RSZ_isLogoClip(clip) {
  return RSZ.isLogoName(clip && clip.name);
}

// Set an overlay clip's vertical Motion Position, keeping X and Scale.
// Returns true if it moved.
function RSZ_setClipY(clip, newY) {
  var motion = RSZ_findComponent(clip, "Motion");
  if (!motion) { return false; }
  var posProp = RSZ_findProp(motion, "Position");
  if (!posProp) { return false; }
  var pos = posProp.getValue(); // [x, y] normalized
  if (pos[1] === newY) { return false; }
  posProp.setValue([pos[0], newY], true);
  return true;
}

// Make a sequence the active one — assignment first, openSequence as fallback
// (needed when the source was picked in the Project panel but not open).
function RSZ_makeActive(seq) {
  try { app.project.activeSequence = seq; } catch (e) {}
  try {
    var a = app.project.activeSequence;
    if ((!a || a.sequenceID !== seq.sequenceID) && seq.sequenceID
        && typeof app.project.openSequence === "function") {
      app.project.openSequence(seq.sequenceID);
    }
  } catch (e2) {}
}

// ---- orchestration ---------------------------------------------------------

function RSZ_guideOf(v) { v = parseFloat(v); return isNaN(v) ? 0.5 : RSZ.clamp01(v); }

function RSZ_normBgTrack(bgTrack) {
  bgTrack = parseInt(bgTrack, 10);
  return (!bgTrack || bgTrack < 1) ? 1 : bgTrack;
}

// Reposition overlays inside `dup`: background track left untouched (scale kept),
// logos left untouched, text/graphic/MOGRT snapped to guideY. Returns the count
// of clips moved.
function RSZ_layoutClips(dup, bgTrack, guideY) {
  var moved = 0;
  var bgIndex = bgTrack - 1;
  // If the configured background track doesn't exist on this sequence, fall back
  // to V1 so the real background is never mistaken for an overlay.
  if (bgIndex < 0 || bgIndex >= dup.videoTracks.numTracks) { bgIndex = 0; }
  for (var vt = 0; vt < dup.videoTracks.numTracks; vt++) {
    var track = dup.videoTracks[vt];
    for (var c = 0; c < track.clips.numItems; c++) {
      var clip = track.clips[c];
      if (vt === bgIndex) {
        // Background: SCALE LEFT UNTOUCHED. The API can't read a clip's native
        // size, so any auto-scale would over-scale (blow up + crop). Keeping the
        // editor's scale means 9:16-source footage stays "Fill frame" going up.
      } else if (RSZ_isLogoClip(clip)) {
        // Logo: left exactly as-is (the editor positions it by hand). Detected
        // only so it isn't snapped to the text guide below.
      } else if (RSZ_isGraphicClip(clip)) {
        // Text / graphic / MOGRT: keep Scale, snap Y to this ratio's guide.
        try { if (RSZ_setClipY(clip, guideY)) { moved++; } } catch (se) {}
      }
    }
  }
  return moved;
}

// ---- Mintegral 16:9 frame ----------------------------------------------------
// Mintegral runs landscape: every MTG 4:5 output also gets a blank 1920×1080
// sequence (30 fps, square pixels, progressive, 48 kHz — the team's "New
// Sequence" settings) with the 4:5 sequence nested on V1/A1, fit to frame, so
// the editor only has to add the side images. Named by the same rule with the
// 16:9 size: "M_SoftyGrace_v1.1_1920x1080".
var RSZ_FRAME = { w: 1920, h: 1080, fps: 30 };
var RSZ_TICKS_PER_SECOND = 254016000000;

// Frame size first (the one setting every host honours, and verified), then
// the rest of the team's preset in a separate best-effort pass — a host that
// rejects e.g. a frame-rate change must not cost us the frame itself.
function RSZ_applyFrameSettings(seq) {
  if (!RSZ_setFrameSize(seq, RSZ_FRAME.w, RSZ_FRAME.h)) { return false; }
  try {
    var st = seq.getSettings(), touched = false;
    if ("previewFrameWidth" in st) { st.previewFrameWidth = RSZ_FRAME.w; st.previewFrameHeight = RSZ_FRAME.h; touched = true; }
    if ("videoFieldType" in st) { st.videoFieldType = 0; touched = true; }              // progressive
    if ("compositeLinearColor" in st) { st.compositeLinearColor = true; touched = true; }
    if ("maximumBitDepth" in st) { st.maximumBitDepth = false; touched = true; }
    if ("maximumRenderQuality" in st) { st.maximumRenderQuality = false; touched = true; }
    if (touched) { seq.setSettings(st); }
  } catch (e1) {}
  try {
    var st2 = seq.getSettings();
    var want = String(RSZ_TICKS_PER_SECOND / RSZ_FRAME.fps);
    if (st2.videoFrameRate && String(st2.videoFrameRate.ticks) !== want && typeof Time !== "undefined") {
      var t = new Time(); t.ticks = want; st2.videoFrameRate = t;
      seq.setSettings(st2);
    }
  } catch (e2) {}
  var chk = seq.getSettings();
  return (chk.videoFrameWidth === RSZ_FRAME.w && chk.videoFrameHeight === RSZ_FRAME.h);
}

// Scale every clip on V1 so the nested w×h sequence fits the frame, centred.
function RSZ_fitV1(seq, w, h) {
  var pct = RSZ.fitScale(w, h, RSZ_FRAME.w, RSZ_FRAME.h);
  if (!seq.videoTracks.numTracks) { return 0; }
  var clips = seq.videoTracks[0].clips, n = 0;
  for (var c = 0; c < clips.numItems; c++) {
    var motion = RSZ_findComponent(clips[c], "Motion");
    if (!motion) { continue; }
    var sc = RSZ_findProp(motion, "Scale"), pos = RSZ_findProp(motion, "Position");
    if (sc) { sc.setValue(pct, true); n++; }
    if (pos) { pos.setValue([0.5, 0.5], true); }
  }
  return n;
}

// Build the 1920×1080 frame around `inner` (a finished 4:5 sequence, or the
// source itself when it already is 4:5), name it `name` and file it in
// `destBin`. Returns a JSON result item; never throws.
function RSZ_makeFrame(inner, baseName, name, destBin, destLabel) {
  var src = ',"src":"' + RSZ_esc(baseName) + '"', frame = null;
  try {
    var g = RSZ_seqGeom(inner);
    if (typeof app.project.createNewSequenceFromClips !== "function") {
      return '{"ratio":"16-9","frame":true' + src + ',"error":"FRAME_UNSUPPORTED"}';
    }
    var before = RSZ_sequenceIdSet();
    frame = app.project.createNewSequenceFromClips(name, [inner.projectItem], destBin || undefined);
    if (!frame || !frame.sequenceID) {
      frame = null;
      var seqs = app.project.sequences;
      for (var i = 0; i < seqs.numSequences; i++) {
        if (!before[seqs[i].sequenceID]) { frame = seqs[i]; break; }
      }
    }
    if (!frame) { return '{"ratio":"16-9","frame":true' + src + ',"error":"FRAME_FAILED"}'; }
    frame.name = name;
    if (!RSZ_applyFrameSettings(frame)) {
      return '{"ratio":"16-9","frame":true' + src + ',"error":"FRAME_SIZE_FAILED","orphan":"' + RSZ_esc(name) + '"}';
    }
    RSZ_fitV1(frame, g.w, g.h);
    var binName = "", binId = "";
    if (RSZ_moveSeqToBin(frame, destBin)) {
      binName = destLabel || String(destBin.name);
      try { binId = String(destBin.nodeId); } catch (ie) {}
    }
    return '{"ratio":"16-9","frame":true,"name":"' + RSZ_esc(name) + '"' + src + ',"moved":0'
         + (binName ? ',"bin":"' + RSZ_esc(binName) + '"' : '')
         + (binId ? ',"binId":"' + RSZ_esc(binId) + '"' : '')
         + ',"seqId":"' + RSZ_esc(String(frame.sequenceID)) + '"}';
  } catch (fe) {
    return '{"ratio":"16-9","frame":true' + src + ',"error":"' + RSZ_esc(String(fe)) + '"'
         + (frame ? ',"orphan":"' + RSZ_esc(name) + '"' : '') + '}';
  }
}

// Duplicate `sourceSeq`, reframe to `tgtRatio`, rename with the platform tag,
// move it into `destBin` (its platform/version bin, else the source's own bin;
// null = leave at root) and lay out
// its clips. Returns a hand-built JSON result item (ExtendScript has no JSON
// global). Isolated so one failing target never aborts the batch.
// `copyOnly`: the target IS the source's ratio — duplicate, rename and file it,
// but leave frame size and every clip exactly as they are.
// `extra` (optional array): MTG pushes its 16:9 frame result here.
// `made` (optional object): receives .seq = the finished sequence, so a later
// GG 16:9 frame can nest it.
function RSZ_makeVariant(sourceSeq, baseName, tgtRatio, platform, bgTrack, guideY, destBin, destLabel, copyOnly, extra, made) {
  var tgt = RSZ.RATIOS[tgtRatio];
  var src = ',"src":"' + RSZ_esc(baseName) + '"';   // which selected sequence this came from
  var dup = null; // visible in catch so a stranded duplicate can be reported
  try {
    // Re-select the source each time so every duplicate derives from the
    // original (also opens it if it was only selected in the Project panel).
    RSZ_makeActive(sourceSeq);
    dup = RSZ_duplicateSequence(sourceSeq);
    if (!dup) {
      return '{"ratio":"' + tgtRatio + '"' + src + ',"error":"DUPLICATE_FAILED"}';
    }
    if (!copyOnly && !RSZ_setFrameSize(dup, tgt.w, tgt.h)) {
      dup.name = RSZ.buildName(baseName, tgtRatio, platform);
      return '{"ratio":"' + tgtRatio + '"' + src + ',"error":"FRAME_SIZE_FAILED","orphan":"'
           + RSZ_esc(dup.name) + '"}';
    }
    dup.name = RSZ.buildName(baseName, tgtRatio, platform);
    // clone() drops the copy at the project root — put it beside its source.
    var binName = "", binId = "";
    if (RSZ_moveSeqToBin(dup, destBin)) {
      binName = destLabel || String(destBin.name);
      try { binId = String(destBin.nodeId); } catch (ie) {}
    }
    var moved = copyOnly ? 0 : RSZ_layoutClips(dup, bgTrack, guideY);
    if (platform === "MTG" && extra) {
      extra.push(RSZ_makeFrame(dup, baseName, RSZ.mintegralName(baseName, "16-9"), destBin, destLabel));
    }
    if (made) { made.seq = dup; }
    return '{"ratio":"' + tgtRatio + '","name":"' + RSZ_esc(dup.name) + '"' + src
         + ',"moved":' + moved + (copyOnly ? ',"copy":true' : '')
         + (binName ? ',"bin":"' + RSZ_esc(binName) + '"' : '')
         + (binId ? ',"binId":"' + RSZ_esc(binId) + '"' : '')
         + ',"seqId":"' + RSZ_esc(String(dup.sequenceID)) + '"}';
  } catch (te) {
    return '{"ratio":"' + tgtRatio + '"' + src + ',"error":"' + RSZ_esc(String(te)) + '"'
         + (dup ? ',"orphan":"' + RSZ_esc(dup.name) + '"' : '') + '}';
  }
}

// Is there already a sequence called exactly `name`?
function RSZ_seqNameExists(name) {
  var seqs = app.project.sequences;
  for (var i = 0; i < seqs.numSequences; i++) {
    try { if (String(seqs[i].name) === name) { return true; } } catch (e) {}
  }
  return false;
}

// Snapshot every selected sequence's identity BEFORE any cloning: clone() adds
// items to the project, which grows the bin tree and can change the Project
// panel selection out from under us. Each job carries its own ratio, geometry
// and bin, so a batch of differently-sized sequences is handled correctly.
function RSZ_snapshotJobs(seqs) {
  var jobs = [];
  for (var i = 0; i < seqs.length; i++) {
    var seq = seqs[i];
    var g, path = [], nm = "";
    try { g = RSZ_seqGeom(seq); } catch (e) { g = { w: 0, h: 0 }; }
    try { nm = String(seq.name); } catch (e1) {}
    try { path = RSZ_binPath(seq.projectItem); } catch (e2) {}
    jobs.push({ seq: seq, name: nm, width: g.w, height: g.h,
                ratio: RSZ.detectRatio(g.w, g.h), path: path,
                bin: path.length ? path[path.length - 1] : null });
  }
  return jobs;
}

// Split a comma-separated ratio list ("4-5,1-1") into an array. Empty/blank
// means "no filter" — every target the platform offers.
function RSZ_parseList(csv) {
  var out = [];
  if (csv === undefined || csv === null) { return out; }
  var parts = String(csv).split(",");
  for (var i = 0; i < parts.length; i++) {
    var t = parts[i];
    while (t.length && t.charAt(0) === " ") { t = t.substring(1); }
    while (t.length && t.charAt(t.length - 1) === " ") { t = t.substring(0, t.length - 1); }
    if (t) { out.push(t); }
  }
  return out;
}

// The one entry point. `platform` is "GG" | "FB" | "PIN" | "MTG" | "APP"; `wantedCsv` is the
// ticked ratio list (blank = all of that platform's ratios). Every selected
// sequence is processed, each with its own ratio, guide and bin; a source whose
// ratio isn't recognised is reported on its own row instead of aborting the run.
// PIN and APP need no known source ratio: PIN always makes 2:3, APP copies as-is.
function RSZ_runResize(platform, wantedCsv, bgTrack, guide9, guide45, guide11, guide23) {
  bgTrack = RSZ_normBgTrack(bgTrack);
  var guideByRatio = {
    "9-16": RSZ_guideOf(guide9), "4-5": RSZ_guideOf(guide45),
    "1-1":  RSZ_guideOf(guide11), "2-3": RSZ_guideOf(guide23)
  };
  var wanted = RSZ_parseList(wantedCsv);
  var needsRatio = (platform !== "PIN" && platform !== "APP");

  var src = RSZ_resolveSources();
  if (!src.seqs.length) { return '{"ok":false,"error":"NO_ACTIVE_SEQUENCE",' + RSZ_sourceDiag() + '}'; }

  var jobs = RSZ_snapshotJobs(src.seqs);
  var parts = [], routeCache = {}, firstDest = null;
  for (var i = 0; i < jobs.length; i++) {
    var j = jobs[i];
    if (needsRatio && !j.ratio) {
      parts.push('{"src":"' + RSZ_esc(j.name) + '","error":"UNKNOWN_RATIO","width":'
               + j.width + ',"height":' + j.height + '}');
      continue;
    }
    var targets = RSZ.targetsFor(platform, j.ratio, wanted);
    if (!targets.length && RSZ.SOURCE_LIMITS[j.ratio] && !RSZ.targetsFor(platform, j.ratio, null).length) {
      // e.g. a 16:9 source on FB: this mode has nothing it may become.
      parts.push('{"src":"' + RSZ_esc(j.name) + '","ratio":"' + j.ratio + '","error":"SOURCE_LIMIT","allowed":"'
               + RSZ.SOURCE_LIMITS[j.ratio].join(",") + '"}');
      continue;
    }
    if (!targets.length) {
      parts.push('{"src":"' + RSZ_esc(j.name) + '","error":"NO_TARGET_SELECTED"}');
      continue;
    }
    // An APP copy has no ratio label to tell it apart, so never make a second one
    // of the same name (also covers picking a sequence that is already Applovin).
    if (platform === "APP") {
      var appName = RSZ.applovinName(j.name);
      if (RSZ_seqNameExists(appName)) {
        parts.push('{"src":"' + RSZ_esc(j.name) + '","name":"' + RSZ_esc(appName) + '","error":"ALREADY_EXISTS"}');
        continue;
      }
    }
    // Route to Timeline/<Platform>/<22x>; fall back to the source's own bin.
    var route = null;
    try { route = RSZ_routeBin(j, platform, routeCache); } catch (re) { route = null; }
    var destBin = route ? route.bin : j.bin;
    if (route && !firstDest) { firstDest = route.bin; }
    var outputs = {};   // ratio -> finished sequence, for the 16:9 frame
    for (var t = 0; t < targets.length; t++) {
      var label = route ? route.path : "";
      if (RSZ.isFrame(targets[t])) {
        var innerRatio = RSZ.PLATFORM_FRAME[platform];
        var inner = outputs[innerRatio] || (innerRatio === j.ratio ? j.seq : null);
        parts.push(inner
          ? RSZ_makeFrame(inner, j.name, RSZ.buildName(j.name, targets[t], platform), destBin, label)
          : '{"ratio":"16-9","frame":true,"src":"' + RSZ_esc(j.name) + '","error":"FRAME_NO_INNER"}');
        continue;
      }
      var extra = [], made = {};
      parts.push(RSZ_makeVariant(j.seq, j.name, targets[t], platform, bgTrack,
                                 guideByRatio[targets[t]], destBin, label,
                                 RSZ.isCopy(platform, j.ratio, targets[t]), extra, made));
      if (made.seq) { outputs[targets[t]] = made.seq; }
      for (var x = 0; x < extra.length; x++) { parts.push(extra[x]); }
    }
  }
  RSZ_makeActive(jobs[0].seq);
  if (firstDest) { RSZ_revealBin(firstDest); }
  return '{"ok":true,"count":' + jobs.length + ',"platform":"' + platform
       + '","from":"' + src.from + '","results":[' + parts.join(",") + '],"error":null}';
}

// Thin wrappers — "all targets this platform offers" (a blank list never adds
// copies or the GG 16:9 frame; the panel passes its ticked list explicitly).
function RSZ_runResizeGG(bgTrack, guide9, guide45, guide11) {
  return RSZ_runResize("GG", "", bgTrack, guide9, guide45, guide11, 0.5);
}
function RSZ_runResizeFB(bgTrack, guide9, guide45) {
  return RSZ_runResize("FB", "", bgTrack, guide9, guide45, 0.5, 0.5);
}
function RSZ_runResizePIN(bgTrack, guide23) {
  return RSZ_runResize("PIN", "", bgTrack, 0.5, 0.5, 0.5, guide23);
}
function RSZ_runResizeMTG(bgTrack, guide45) {
  return RSZ_runResize("MTG", "4-5", bgTrack, 0.5, guide45, 0.5, 0.5);
}
function RSZ_runResizeAPP() {
  return RSZ_runResize("APP", "same", 1, 0.5, 0.5, 0.5, 0.5);
}
