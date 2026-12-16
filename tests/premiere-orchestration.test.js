// Orchestration tests: run the REAL jsx/premiere.jsx against a fake Premiere DOM.
// Covers what pure-logic tests can't — batch resize over a multi-sequence
// selection, per-source bin placement, naming, and the guide/logo layout rules.
//
// The fake mirrors the collection APIs the panel actually uses:
//   project.sequences.numSequences | rootItem.children.numItems
//   sequence.videoTracks.numTracks | track.clips.numItems
//   clip.components.numItems       | component.properties.numItems
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const PANEL = path.join(__dirname, "..", "com.oneclickresize.panel");

// Load resize-core into premiere.jsx in place of its #include, then evaluate —
// the RSZ_* functions land in this module's scope.
const core = fs.readFileSync(path.join(PANEL, "jsx", "resize-core.jsx"), "utf8");
const dom = fs.readFileSync(path.join(PANEL, "jsx", "premiere.jsx"), "utf8")
  .replace(/^#include\s+"resize-core\.jsx"\s*$/m, core);
eval(dom);

// ---- fake Premiere DOM ------------------------------------------------------

function arrayLike(items, countKey) {
  const o = {};
  o[countKey || "numItems"] = items.length;
  items.forEach((it, i) => { o[i] = it; });
  return o;
}

function setup() {
  let nodeSeq = 0;
  const nid = () => "node-" + (++nodeSeq);
  const sequences = [];
  const rootChildren = [];
  const moves = [];                 // every projectItem.moveBin() call
  let activeSequence = null;

  // kind: undefined = plain footage | "mogrt" = component named "Graphics"
  // | "text" = Type-tool text layer, whose graphic component is named after the
  //   TEXT ITSELF (real Premiere behaviour) leaving "Vector Motion" as the marker.
  function makeClip(name, kind) {
    const pos = [0.5, 0.5];
    let scale = 100;
    const comps = [{
      displayName: "Motion",
      properties: arrayLike([
        { displayName: "Position",
          getValue: () => pos.slice(),
          setValue: (v) => { pos[0] = v[0]; pos[1] = v[1]; } },
        { displayName: "Scale", getValue: () => scale, setValue: (v) => { scale = v; } }
      ])
    }];
    if (kind === "mogrt") {
      comps.push({ displayName: "Graphics", properties: arrayLike([]) });
    } else if (kind === "text") {
      comps.push({ displayName: "Vector Motion", properties: arrayLike([]) });
      comps.push({ displayName: name, properties: arrayLike([]) });  // named after the text
    }
    return { name, components: arrayLike(comps), y: () => pos[1], scale: () => scale };
  }

  // A sequence's clips as data, so clone() can rebuild the SAME shape (the real
  // clone copies the timeline; the layout pass then runs on the copy, not the
  // source). Each track is a list of [clipName, kind].
  const DEFAULT_SPEC = [
    [["bg footage.mp4", null]],                                        // V1 background
    [["Text All-In-One", "mogrt"],                                     // V2 overlays
     ["For my full-busted ladies out there", "text"],
     ["fav video logo", "mogrt"]]
  ];

  function makeSeq(name, w, h, spec, audioSpec) {
    const st = { videoFrameWidth: w, videoFrameHeight: h };
    const shape = spec || DEFAULT_SPEC;
    const seq = {
      name,
      sequenceID: "seq-" + (sequences.length + 1) + "-" + name,
      getSettings: () => ({ ...st }),
      setSettings: (s) => { st.videoFrameWidth = s.videoFrameWidth; st.videoFrameHeight = s.videoFrameHeight; },
      videoTracks: arrayLike(
        shape.map(track => ({ clips: arrayLike(track.map(([n, k]) => makeClip(n, k))) })),
        "numTracks"),
      audioTracks: arrayLike((audioSpec || []).map(track => ({ clips: arrayLike(track.map(n => ({ name: n }))) })), "numTracks"),
      // Real clone() returns nothing and drops the copy at the project ROOT.
      clone() {
        const copy = makeSeq(this.name + " Copy", st.videoFrameWidth, st.videoFrameHeight, shape);
        rootChildren.push(copy.projectItem);
      }
    };
    seq.projectItem = {
      nodeId: nid(), type: 1,
      get name() { return seq.name; },      // real Premiere keeps both names in sync
      isSequence: () => true,
      moveBin: (dest) => { moves.push({ seq: seq.name, bin: dest.name }); }
    };
    sequences.push(seq);
    return seq;
  }

  const frames = [];                // every createNewSequenceFromClips() call
  const created = [];               // every createBin() call, as "parent/child"
  const selectedBins = [];          // every bin.select() call (reveal)
  function makeBin(name, kids) {
    kids = kids || [];
    const bin = { nodeId: nid(), name, type: 2, isSequence: () => false,
                  get children() { return arrayLike(kids); },
                  createBin(n) { const b = makeBin(n, []); kids.push(b); created.push(name + "/" + n); return b; },
                  select() { selectedBins.push(name); } };
    return bin;
  }

  let selection = [];
  global.app = {
    project: {
      get sequences() { return arrayLike(sequences, "numSequences"); },
      get rootItem() {
        return { nodeId: "ROOT", name: "root", type: 2,
                 get children() { return arrayLike(rootChildren); } };
      },
      get activeSequence() { return activeSequence; },
      set activeSequence(s) { activeSequence = s; },
      openSequence: () => {},
      // Real Premiere: a new sequence matching the first clip, the items laid on
      // V1 (video) and A1 (audio), created inside destBin.
      createNewSequenceFromClips(name, items, destBin) {
        const inner = sequences.find(q => q.projectItem === items[0]);
        const g = inner.getSettings();
        const seq = makeSeq(name, g.videoFrameWidth, g.videoFrameHeight,
                            [items.map(it => [it.name, null])], [items.map(it => it.name)]);
        frames.push({ name, bin: destBin ? destBin.name : null, seq });
        return seq;
      }
    },
    getCurrentProjectViewSelection: () => selection
  };

  return {
    makeSeq, makeBin, moves, rootChildren, created, selectedBins, frames,
    select: (items) => { selection = items; },
    setActive: (s) => { activeSequence = s; }
  };
}

// Three 9:16 sequences inside one bin — the shape of a real batch selection.
function threeInABin(env) {
  const seqs = ["19.0", "19.1", "19.2"].map(v => env.makeSeq("Veracomfort vid " + v + " [ed.a][ed.b]", 1080, 1920));
  const bin = env.makeBin("19x", seqs.map(s => s.projectItem));
  env.rootChildren.push(bin);
  env.select(seqs.map(s => s.projectItem));
  return seqs;
}

// ---- tests -----------------------------------------------------------------

test("info probe reports how many sequences a run would process", () => {
  const env = setup();
  threeInABin(env);
  const info = JSON.parse(RSZ_activeSequenceInfo());
  assert.strictEqual(info.count, 3);
  assert.strictEqual(info.from, "selection");
  assert.strictEqual(info.ratio, "9-16");
});

test("GG resizes EVERY selected sequence (3 sources -> 6 variants)", () => {
  const env = setup();
  threeInABin(env);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.4, 0.3, 0.5));
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.count, 3);
  assert.strictEqual(res.results.length, 6);
  const names = res.results.map(r => r.name);
  assert.ok(names.every(n => / (4x5|1x1) GG$/.test(n)), names.join(" | "));
  // each source contributed exactly its two other ratios
  ["19.0", "19.1", "19.2"].forEach(v => {
    assert.strictEqual(names.filter(n => n.indexOf(v) !== -1).length, 2, v);
  });
  assert.ok(res.results.every(r => r.src), "each variant names its source");
});

test("every new sequence is moved into its source's bin", () => {
  const env = setup();
  threeInABin(env);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.5, 0.5));
  assert.ok(res.results.every(r => r.bin === "19x"), JSON.stringify(res.results));
  assert.strictEqual(env.moves.length, 6);
});

test("a source at the project root stays at the root", () => {
  const env = setup();
  const seq = env.makeSeq("Loose master", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.5, 0.5));
  assert.ok(res.results.every(r => !r.bin), JSON.stringify(res.results));
  assert.strictEqual(env.moves.length, 0);
});

test("layout moves the text/graphic to the guide and leaves logos alone", () => {
  const env = setup();
  threeInABin(env);
  // 4:5 guide 0.30 differs from the clips' 0.5; 1:1 guide stays at 0.5.
  const res = JSON.parse(RSZ_runResizeGG(1, 0.4, 0.30, 0.5));
  const moved45 = res.results.filter(r => r.ratio === "4-5").map(r => r.moved);
  const moved11 = res.results.filter(r => r.ratio === "1-1").map(r => r.moved);
  // Two clips per variant: the MOGRT and the Type-tool text layer. The logo is a
  // graphic too but must be skipped by name — a 3 here would mean logos moved.
  assert.deepStrictEqual(moved45, [2, 2, 2]);
  assert.deepStrictEqual(moved11, [0, 0, 0]);
});

test("PIN gives exactly one 2:3 sequence per selected source", () => {
  const env = setup();
  threeInABin(env);
  const res = JSON.parse(RSZ_runResizePIN(1, 0.55));
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.results.length, 3);
  assert.ok(res.results.every(r => / 2x3 PIN$/.test(r.name)), JSON.stringify(res.results));
  assert.ok(res.results.every(r => r.bin === "19x"));
});

test("an odd-ratio source is skipped per-sequence, never aborting the batch", () => {
  const env = setup();
  const good = env.makeSeq("Good 9x16", 1080, 1920);
  const odd = env.makeSeq("Weird scope master", 2048, 858);     // 2.39:1
  env.rootChildren.push(good.projectItem, odd.projectItem);
  env.select([good.projectItem, odd.projectItem]);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.5, 0.5));
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.results.length, 3);          // 2 variants + 1 skip
  const skipped = res.results.filter(r => r.error === "UNKNOWN_RATIO");
  assert.strictEqual(skipped.length, 1);
  assert.strictEqual(skipped[0].src, "Weird scope master");
});

test("PIN accepts any source ratio", () => {
  const env = setup();
  const odd = env.makeSeq("Weird 16x9 master", 1920, 1080);
  env.rootChildren.push(odd.projectItem);
  env.select([odd.projectItem]);
  const res = JSON.parse(RSZ_runResizePIN(1, 0.5));
  assert.strictEqual(res.results.length, 1);
  assert.strictEqual(res.results[0].name, "Weird 16x9 master 2x3 PIN");
});

test("duplicate selection entries are processed once", () => {
  const env = setup();
  const seq = env.makeSeq("Only one", 1080, 1080);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem, seq.projectItem]);   // same item twice
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.5, 0.5));
  assert.strictEqual(res.count, 1);
  assert.strictEqual(res.results.length, 2);        // 9x16 + 4x5, not four
});

test("falls back to the active sequence when nothing is selected", () => {
  const env = setup();
  const seq = env.makeSeq("Open one", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([]);
  env.setActive(seq);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.5, 0.5));
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.from, "active");
  assert.strictEqual(res.results.length, 2);
});

test("no selection and no open sequence reports NO_ACTIVE_SEQUENCE", () => {
  const env = setup();
  env.select([]);
  env.setActive(null);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.5, 0.5));
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, "NO_ACTIVE_SEQUENCE");
  const pin = JSON.parse(RSZ_runResizePIN(1, 0.5));
  assert.strictEqual(pin.ok, false);
});

test("Type-tool text layers are detected (component named after the text, not \"Graphic\")", () => {
  const env = setup();
  const seq = env.makeSeq("Solo", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.25, 0.5));
  // V2 holds a MOGRT + a text layer + a logo; only the first two follow the guide.
  const r45 = res.results.find(r => r.ratio === "4-5");
  assert.strictEqual(r45.moved, 2);
});

test("a Type-tool text layer named like a logo is still left alone", () => {
  const env = setup();
  // one overlay track holding only a logo-named text layer
  const seq = env.makeSeq("LogoOnly", 1080, 1920, [
    [["bg footage.mp4", null]],
    [["fav video logo", "text"]]
  ]);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.25, 0.5));
  assert.ok(res.results.every(r => r.moved === 0), JSON.stringify(res.results));
});

test("FB makes one 4:5 from a 9:16 source", () => {
  const env = setup();
  const seq = env.makeSeq("Reel", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResize("FB", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.platform, "FB");
  assert.strictEqual(res.results.length, 1);
  assert.strictEqual(res.results[0].name, "Reel 4x5 FB");
});

test("FB from a 1:1 source offers both 9:16 and 4:5", () => {
  const env = setup();
  const seq = env.makeSeq("Square", 1080, 1080);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResize("FB", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.deepStrictEqual(res.results.map(r => r.name), ["Square 9x16 FB", "Square 4x5 FB"]);
});

test("unticking a size keeps the panel from creating it", () => {
  const env = setup();
  const seq = env.makeSeq("Reel", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  // GG would normally make 4:5 AND 1:1 — ask for 4:5 only
  const res = JSON.parse(RSZ_runResize("GG", "4-5", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results.length, 1);
  assert.strictEqual(res.results[0].ratio, "4-5");
});

test("a source left with no ticked target is reported, not silently skipped", () => {
  const env = setup();
  const seq = env.makeSeq("Reel", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  // only 9:16 ticked, but that IS the source ratio (FB makes no same-ratio copy)
  const res = JSON.parse(RSZ_runResize("FB", "9-16", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.results.length, 1);
  assert.strictEqual(res.results[0].error, "NO_TARGET_SELECTED");
});

test("the probe reports a readable label even for a ratio it cannot resize", () => {
  const env = setup();
  const pin = env.makeSeq("Pin board", 1080, 1620);   // 2:3 — a PIN output
  env.rootChildren.push(pin.projectItem);
  env.select([pin.projectItem]);
  const info = JSON.parse(RSZ_activeSequenceInfo());
  assert.strictEqual(info.label, "2 : 3");   // shown in the panel
  assert.strictEqual(info.ratio, null);      // but never a GG/FB source
  assert.deepStrictEqual(info.ratios, []);   // so it constrains no chip
  // GG on it is refused per-source rather than producing junk
  const res = JSON.parse(RSZ_runResize("GG", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results[0].error, "UNKNOWN_RATIO");
});

test("the probe lists the distinct source ratios of a selection", () => {
  const env = setup();
  const a = env.makeSeq("Tall", 1080, 1920);
  const b = env.makeSeq("Square", 1080, 1080);
  env.rootChildren.push(a.projectItem, b.projectItem);
  env.select([a.projectItem, b.projectItem]);
  const info = JSON.parse(RSZ_activeSequenceInfo());
  assert.deepStrictEqual(info.ratios, ["9-16", "1-1"]);
  assert.strictEqual(info.count, 2);
});

// ---- platform bin routing ---------------------------------------------------

// The real project layout from the team's screenshots:
//   Timeline/Google/{1x..20x}   Timeline/Facebook/{v1,v2,v3/{1x..23x}}   Timeline/Pinterest/{5x..21x}
function teamProject(env, srcVersion) {
  const seqs = ["0", "1", "2"].map(m => env.makeSeq("Veracomfort vid " + srcVersion + "." + m + " [c.p][t.n]", 1080, 1920));
  const v3kids = [];
  for (let i = 1; i <= 23; i++) {
    v3kids.push(env.makeBin(i + "x", i === srcVersion ? seqs.map(s => s.projectItem) : []));
  }
  const fb = env.makeBin("Facebook", [env.makeBin("v1", [env.makeBin("1x")]), env.makeBin("v2", [env.makeBin("1x")]),
                                      env.makeBin("v3", v3kids)]);
  const gg = env.makeBin("Google", [1, 2, 5, 7, 20].map(i => env.makeBin(i + "x")));
  const pin = env.makeBin("Pinterest", [5, 6, 21].map(i => env.makeBin(i + "x")));
  const tl = env.makeBin("Timeline", [env.makeBin("Amazon"), fb, gg, pin]);
  env.rootChildren.push(tl);
  env.select(seqs.map(s => s.projectItem));
  return { seqs, gg, fb, pin, tl };
}

test("GG routes a v22 batch into Timeline/Google/22x, creating it once", () => {
  const env = setup();
  teamProject(env, 22);
  const res = JSON.parse(RSZ_runResize("GG", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results.length, 6);
  assert.ok(res.results.every(r => r.bin === "Timeline/Google/22x"), JSON.stringify(res.results));
  assert.deepStrictEqual(env.created, ["Google/22x"]);         // one bin for all three sources
  assert.ok(env.moves.every(m => m.bin === "22x"));
  assert.deepStrictEqual(env.selectedBins, ["22x"]);           // revealed
});

test("FB reuses the existing Facebook/v3/22x (the latest vN container)", () => {
  const env = setup();
  teamProject(env, 22);
  const res = JSON.parse(RSZ_runResize("FB", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.ok(res.results.every(r => r.bin === "Timeline/Facebook/v3/22x"), JSON.stringify(res.results));
  assert.deepStrictEqual(env.created, []);
});

test("FB creates a missing version inside the latest vN container", () => {
  const env = setup();
  teamProject(env, 22);
  const s = env.makeSeq("Veracomfort vid 24.0", 1080, 1920);   // no 24x anywhere yet
  env.rootChildren.push(s.projectItem);
  env.select([s.projectItem]);
  const res = JSON.parse(RSZ_runResize("FB", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results[0].bin, "Timeline/Facebook/v3/24x");
  assert.deepStrictEqual(env.created, ["v3/24x"]);
});

test("PIN goes to Timeline/Pinterest/<n>x", () => {
  const env = setup();
  teamProject(env, 22);
  const res = JSON.parse(RSZ_runResize("PIN", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.ok(res.results.every(r => r.bin === "Timeline/Pinterest/22x"), JSON.stringify(res.results));
});

test("the new bin follows the siblings' naming style (v21 -> v22)", () => {
  const env = setup();
  const s = env.makeSeq("Brand vid22.0", 1080, 1920);
  env.rootChildren.push(env.makeBin("Sequence", [env.makeBin("GG", [env.makeBin("v20"), env.makeBin("v21")])]),
                        s.projectItem);
  env.select([s.projectItem]);
  const res = JSON.parse(RSZ_runResize("GG", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.ok(res.results.every(r => r.bin === "Sequence/GG/v22"), JSON.stringify(res.results));
});

test("a missing platform bin copies the short GG/FB convention", () => {
  const env = setup();
  const s = env.makeSeq("Brand vid9.1", 1080, 1920);
  env.rootChildren.push(env.makeBin("Timeline", [env.makeBin("GG"), env.makeBin("FB")]), s.projectItem);
  env.select([s.projectItem]);
  const res = JSON.parse(RSZ_runResize("PIN", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results[0].bin, "Timeline/PIN/v9");
  assert.deepStrictEqual(env.created, ["Timeline/PIN", "PIN/v9"]);
});

test("FB picks the vN container with the most bins, not the newest one", () => {
  const env = setup();
  const s = env.makeSeq("Veracomfort vid 30.0", 1080, 1920);
  const busy = [1, 2, 3, 4, 5].map(i => env.makeBin(i + "x"));
  env.rootChildren.push(env.makeBin("Timeline", [env.makeBin("Facebook", [
    env.makeBin("v2", busy), env.makeBin("v3", [env.makeBin("1x")])])]), s.projectItem);
  env.select([s.projectItem]);
  const res = JSON.parse(RSZ_runResize("FB", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results[0].bin, "Timeline/Facebook/v2/30x");
});

test("a missing platform bin is created under Timeline", () => {
  const env = setup();
  const s = env.makeSeq("Brand vid9.1", 1080, 1920);
  env.rootChildren.push(env.makeBin("Timeline", [env.makeBin("Google")]), s.projectItem);
  env.select([s.projectItem]);
  const res = JSON.parse(RSZ_runResize("PIN", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results[0].bin, "Timeline/Pinterest/v9");      // nothing to copy -> v-style
  assert.deepStrictEqual(env.created, ["Timeline/Pinterest", "Pinterest/v9"]);
});

test("no Timeline/Sequence bin -> falls back to the source's own bin", () => {
  const env = setup();
  threeInABin(env);          // "19x" at the root, no Timeline bin
  const res = JSON.parse(RSZ_runResize("GG", "", 1, 0.5, 0.5, 0.5, 0.5));
  assert.ok(res.results.every(r => r.bin === "19x"));
  assert.deepStrictEqual(env.created, []);
});

test("a mixed batch (v22 + v23 in different bins) lands each version in its own bin", () => {
  const env = setup();
  teamProject(env, 22);
  const v23 = ["0", "1"].map(m => env.makeSeq("Veracomfort vid 23." + m, 1080, 1920));
  env.rootChildren.push(env.makeBin("incoming", v23.map(s => s.projectItem)));   // a different source bin
  const v22 = env.makeSeq("Veracomfort vid 22.9", 1080, 1920);
  env.rootChildren.push(v22.projectItem);
  env.select(v23.map(s => s.projectItem).concat([v22.projectItem]));
  const res = JSON.parse(RSZ_runResize("GG", "", 1, 0.5, 0.5, 0.5, 0.5));
  const binsOf = (v) => [...new Set(res.results.filter(r => r.src.indexOf("vid " + v) !== -1).map(r => r.bin))];
  assert.deepStrictEqual(binsOf("23."), ["Timeline/Google/23x"]);
  assert.deepStrictEqual(binsOf("22."), ["Timeline/Google/22x"]);
  assert.deepStrictEqual(env.created.sort(), ["Google/22x", "Google/23x"]);
  // every row carries its bin's id so the panel can select it on click
  assert.ok(res.results.every(r => r.binId), JSON.stringify(res.results));
  const id22 = res.results.find(r => r.bin === "Timeline/Google/22x").binId;
  env.selectedBins.length = 0;
  assert.strictEqual(RSZ_revealBinById(id22), "ok");
  assert.deepStrictEqual(env.selectedBins, ["22x"]);
  assert.strictEqual(RSZ_revealBinById("nope"), "missing");
  // clicking a row opens THAT new sequence
  const row = res.results.find(r => r.name === "Veracomfort vid 23.1 1x1 GG");
  assert.ok(row.seqId);
  assert.strictEqual(RSZ_revealSequence(row.seqId), "ok");
  assert.strictEqual(app.project.activeSequence.name, "Veracomfort vid 23.1 1x1 GG");
  assert.strictEqual(RSZ_revealSequence("nope"), "missing");
});

test("GG with the source's own ratio ticked makes an untouched copy in the Google bin", () => {
  const env = setup();
  teamProject(env, 22);
  const res = JSON.parse(RSZ_runResize("GG", "9-16,4-5", 1, 0.5, 0.25, 0.5, 0.5));
  assert.strictEqual(res.results.length, 6);                  // 3 sources × (copy + 4:5)
  const copies = res.results.filter(r => r.ratio === "9-16");
  assert.strictEqual(copies.length, 3);
  copies.forEach(r => {
    assert.strictEqual(r.copy, true);
    assert.strictEqual(r.moved, 0);                           // no clip touched
    assert.ok(/ 9x16 GG$/.test(r.name), r.name);
    assert.strictEqual(r.bin, "Timeline/Google/22x");
  });
  const seq = app.project.sequences;
  for (let i = 0; i < seq.numSequences; i++) {
    if (/ 9x16 GG$/.test(seq[i].name)) {
      assert.deepStrictEqual([seq[i].getSettings().videoFrameWidth, seq[i].getSettings().videoFrameHeight], [1080, 1920]);
    }
  }
  assert.ok(res.results.filter(r => r.ratio === "4-5").every(r => !r.copy && r.moved === 2));
});

test("blank target list keeps the old GG behaviour (no same-ratio copy)", () => {
  const env = setup();
  threeInABin(env);
  const res = JSON.parse(RSZ_runResizeGG(1, 0.5, 0.5, 0.5));
  assert.ok(res.results.every(r => !r.copy && r.ratio !== "9-16"));
});

// A 16:9 GG source filed like the real Daisy Bra project: Timeline/Google/v84.
function landscapeProject(env) {
  const seq = env.makeSeq("DaisyBra v84.0 [c.phuong.mainguyen][tung.thanhnguyen] 16x9 GG", 1920, 1080);
  const v84 = env.makeBin("v84", [seq.projectItem]);
  const gg = env.makeBin("Google", [v84, env.makeBin("v85"), env.makeBin("v88")]);
  env.rootChildren.push(env.makeBin("Timeline", [env.makeBin("Facebook"), gg]));
  env.select([seq.projectItem]);
  return seq;
}

test("GG on a 16:9 source makes one 1:1 in the same Google version bin", () => {
  const env = setup();
  landscapeProject(env);
  const info = JSON.parse(RSZ_activeSequenceInfo());
  assert.strictEqual(info.ratio, "16-9");
  assert.deepStrictEqual(info.ratios, ["16-9"]);
  // the panel still sends every ticked chip; only 1:1 may come out
  const res = JSON.parse(RSZ_runResize("GG", "9-16,4-5,1-1", 1, 0.5, 0.5, 0.3, 0.5));
  assert.strictEqual(res.results.length, 1, JSON.stringify(res.results));
  const r = res.results[0];
  assert.strictEqual(r.ratio, "1-1");
  assert.strictEqual(r.name, "DaisyBra v84.0 [c.phuong.mainguyen][tung.thanhnguyen] 1x1 GG");
  assert.strictEqual(r.bin, "Timeline/Google/v84");
  assert.strictEqual(r.moved, 2);                     // text + MOGRT to the 1:1 guide, logo left
  assert.deepStrictEqual(env.created, []);            // v84 already existed
  const seqs = app.project.sequences;
  for (let i = 0; i < seqs.numSequences; i++) {
    if (seqs[i].name === r.name) {
      const st = seqs[i].getSettings();
      assert.deepStrictEqual([st.videoFrameWidth, st.videoFrameHeight], [1080, 1080]);
    }
  }
});

test("GG on a 16:9 source with 1:1 unticked reports nothing to do", () => {
  const env = setup();
  landscapeProject(env);
  const res = JSON.parse(RSZ_runResize("GG", "9-16,4-5", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results.length, 1);
  assert.strictEqual(res.results[0].error, "NO_TARGET_SELECTED");
});

test("FB on a 16:9 source explains it only resizes to 1:1", () => {
  const env = setup();
  landscapeProject(env);
  const res = JSON.parse(RSZ_runResize("FB", "9-16,4-5", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results.length, 1);
  assert.strictEqual(res.results[0].error, "SOURCE_LIMIT");
  assert.strictEqual(res.results[0].allowed, "1-1");
});

test("MTG makes one 4:5 Mintegral per source in Timeline/Mintegral/vN", () => {
  const env = setup();
  teamProject(env, 22);
  const res = JSON.parse(RSZ_runResizeMTG(1, 0.3));
  assert.strictEqual(res.platform, "MTG");
  assert.strictEqual(res.results.length, 6);                 // 3 × (4:5 + its 16:9 frame)
  const tall = res.results.filter(r => !r.frame);
  const wide = res.results.filter(r => r.frame);
  assert.strictEqual(tall.length, 3);
  // each 4:5 is followed by its own 1920×1080 frame, same name rule, same bin
  wide.forEach((r, i) => {
    assert.ok(!r.error, r.error);
    assert.strictEqual(r.ratio, "16-9");
    assert.strictEqual(r.name, tall[i].name.replace(/_1080x1350$/, "_1920x1080"));
    assert.strictEqual(r.bin, "Timeline/Mintegral/v22");
  });
  assert.strictEqual(env.frames.length, 3);
  env.frames.forEach((f, i) => {
    const st = f.seq.getSettings();
    assert.deepStrictEqual([st.videoFrameWidth, st.videoFrameHeight], [1920, 1080]);
    assert.strictEqual(f.bin, "v22");
    // the 4:5 sequence sits alone on V1 and A1, fit to frame (1350 -> 1080 = 80%)
    const v1 = f.seq.videoTracks[0].clips;
    assert.strictEqual(v1.numItems, 1);
    assert.strictEqual(v1[0].name, tall[i].name);
    assert.strictEqual(v1[0].scale(), 80);
    assert.strictEqual(v1[0].y(), 0.5);
    assert.strictEqual(f.seq.audioTracks[0].clips[0].name, tall[i].name);
  });
  tall.forEach(r => {
    assert.strictEqual(r.ratio, "4-5");
    assert.ok(/^M_Veracomfort_v22\.[0-2]_1080x1350$/.test(r.name), r.name);
    assert.strictEqual(r.moved, 2);                       // text + MOGRT to the 4:5 guide
    assert.ok(!r.copy);
    assert.strictEqual(r.bin, "Timeline/Mintegral/v22");
  });
  // Timeline uses full names (Google/Facebook/Pinterest) -> "Mintegral", created once
  assert.deepStrictEqual(env.created, ["Timeline/Mintegral", "Mintegral/v22"]);
});

test("MTG on a 4:5 source makes an untouched copy", () => {
  const env = setup();
  const seq = env.makeSeq("Brand v5.0 [a][b] 4x5 FB", 1080, 1350);
  env.rootChildren.push(env.makeBin("Timeline", [env.makeBin("FB", [env.makeBin("v5", [seq.projectItem])])]));
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResize("MTG", "4-5", 1, 0.5, 0.3, 0.5, 0.5));
  assert.strictEqual(res.results.length, 2);
  const r = res.results[0];
  assert.strictEqual(res.results[1].name, "M_Brand_v5.0_1920x1080");
  assert.strictEqual(env.frames[0].seq.videoTracks[0].clips[0].scale(), 80);
  assert.strictEqual(r.copy, true);
  assert.strictEqual(r.moved, 0);
  assert.strictEqual(r.name, "M_Brand_v5.0_1080x1350");
  assert.strictEqual(r.bin, "Timeline/MTG/v5");           // short convention (FB) -> MTG
});

test("MTG on a 16:9 source explains it only resizes to 1:1", () => {
  const env = setup();
  landscapeProject(env);
  const res = JSON.parse(RSZ_runResize("MTG", "4-5", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(res.results[0].error, "SOURCE_LIMIT");
});

test("MTG still keeps the 4:5 when the host can't build the 16:9 frame", () => {
  const env = setup();
  const seq = env.makeSeq("SoftyGrace v31.2 [a][b]", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  delete app.project.createNewSequenceFromClips;
  const res = JSON.parse(RSZ_runResizeMTG(1, 0.3));
  assert.strictEqual(res.results.length, 2);
  assert.strictEqual(res.results[0].name, "M_SoftyGrace_v31.2_1080x1350");
  assert.ok(!res.results[0].error);
  assert.strictEqual(res.results[1].error, "FRAME_UNSUPPORTED");
});

test("FB and PIN never build a 16:9 frame; GG only when 16:9 is ticked", () => {
  const env = setup();
  teamProject(env, 22);
  JSON.parse(RSZ_runResize("FB", "", 1, 0.5, 0.3, 0.5, 0.5));
  JSON.parse(RSZ_runResize("PIN", "", 1, 0.5, 0.3, 0.5, 0.5));
  JSON.parse(RSZ_runResize("GG", "", 1, 0.5, 0.3, 0.5, 0.5));
  JSON.parse(RSZ_runResize("GG", "4-5,1-1", 1, 0.5, 0.3, 0.5, 0.5));
  assert.strictEqual(env.frames.length, 0);
});

test("GG 16:9 ticked: a 1920×1080 '… 16x9 GG' frame holding the 4:5 GG", () => {
  const env = setup();
  teamProject(env, 22);
  const res = JSON.parse(RSZ_runResize("GG", "4-5,1-1,16-9", 1, 0.5, 0.3, 0.5, 0.5));
  assert.strictEqual(res.results.length, 9);                // 3 × (4:5, 1:1, 16:9)
  const wide = res.results.filter(r => r.frame);
  assert.strictEqual(wide.length, 3);
  wide.forEach((r, i) => {
    assert.ok(!r.error, r.error);
    assert.ok(/ 16x9 GG$/.test(r.name), r.name);
    assert.strictEqual(r.bin, "Timeline/Google/22x");
    const f = env.frames[i];
    const st = f.seq.getSettings();
    assert.deepStrictEqual([st.videoFrameWidth, st.videoFrameHeight], [1920, 1080]);
    const v1 = f.seq.videoTracks[0].clips;
    assert.strictEqual(v1.numItems, 1);
    assert.ok(/ 4x5 GG$/.test(v1[0].name), v1[0].name);      // the 4:5 GG, not the source
    assert.strictEqual(v1[0].scale(), 80);
    assert.strictEqual(f.seq.audioTracks[0].clips[0].name, v1[0].name);
  });
});

test("GG 16:9 alone still makes the 4:5 it needs", () => {
  const env = setup();
  const seq = env.makeSeq("Brand v3.0 [a]", 1080, 1920);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResize("GG", "16-9", 1, 0.5, 0.3, 0.5, 0.5));
  assert.deepStrictEqual(res.results.map(r => r.name), ["Brand v3.0 [a] 4x5 GG", "Brand v3.0 [a] 16x9 GG"]);
});

test("GG 16:9 on a 4:5 source nests the source itself (no extra copy)", () => {
  const env = setup();
  const seq = env.makeSeq("Brand v3.0 [a] 4x5", 1080, 1350);
  env.rootChildren.push(seq.projectItem);
  env.select([seq.projectItem]);
  const res = JSON.parse(RSZ_runResize("GG", "9-16,1-1,16-9", 1, 0.5, 0.3, 0.5, 0.5));
  assert.deepStrictEqual(res.results.map(r => r.name),
    ["Brand v3.0 [a] 9x16 GG", "Brand v3.0 [a] 1x1 GG", "Brand v3.0 [a] 16x9 GG"]);
  assert.strictEqual(env.frames[0].seq.videoTracks[0].clips[0].name, "Brand v3.0 [a] 4x5");
});

test("GG on a 16:9 source makes no 16:9 frame", () => {
  const env = setup();
  landscapeProject(env);
  const res = JSON.parse(RSZ_runResize("GG", "9-16,4-5,1-1,16-9", 1, 0.5, 0.5, 0.5, 0.5));
  assert.strictEqual(env.frames.length, 0);
  assert.ok(res.results.every(r => r.ratio === "1-1"));
});

test("APP copies every source untouched into Timeline/Applovin/vN", () => {
  const env = setup();
  teamProject(env, 22);
  const res = JSON.parse(RSZ_runResizeAPP());
  assert.strictEqual(res.platform, "APP");
  assert.strictEqual(res.results.length, 3);
  res.results.forEach((r, i) => {
    assert.ok(!r.error, r.error);
    assert.strictEqual(r.name, "Veracomfort vid 22." + i + " [c.p][t.n] Applovin");
    assert.strictEqual(r.copy, true);
    assert.strictEqual(r.moved, 0);
    assert.strictEqual(r.bin, "Timeline/Applovin/v22");
    const made = Object.values(app.project.sequences).find(q => q && q.sequenceID === r.seqId), st = made.getSettings();
    assert.deepStrictEqual([st.videoFrameWidth, st.videoFrameHeight], [1080, 1920]);
    assert.strictEqual(made.videoTracks[1].clips[0].y(), 0.5);      // text not moved
  });
  assert.deepStrictEqual(env.created, ["Timeline/Applovin", "Applovin/v22"]);
  assert.strictEqual(env.frames.length, 0);
  // a second press makes nothing new
  const again = JSON.parse(RSZ_runResizeAPP());
  assert.ok(again.results.every(r => r.error === "ALREADY_EXISTS"), JSON.stringify(again.results));
});

test("APP reuses an existing Applovin/vN bin and accepts any frame size", () => {
  const env = setup();
  const seq = env.makeSeq("DaisyBra v94.0 [a][b]", 1200, 628);       // not a ratio we know
  env.rootChildren.push(env.makeBin("Timeline", [
    env.makeBin("Facebook", [env.makeBin("v94", [seq.projectItem])]),
    env.makeBin("Applovin", [env.makeBin("v93"), env.makeBin("v94"), env.makeBin("vs2")])]));
  env.select([seq.projectItem]);
  const r = JSON.parse(RSZ_runResizeAPP()).results[0];
  assert.strictEqual(r.name, "DaisyBra v94.0 [a][b] Applovin");
  assert.strictEqual(r.bin, "Timeline/Applovin/v94");
  assert.deepStrictEqual(env.created, []);
});

test("APP without a version goes to the Applovin bin; inside Applovin it stays put", () => {
  const env = setup();
  const a = env.makeSeq("DaisyBra vs5.0 [a]", 1080, 1920), b = env.makeSeq("DaisyBra vs2.1 [a]", 1080, 1920);
  env.rootChildren.push(env.makeBin("Timeline", [
    env.makeBin("Facebook", [a.projectItem]),
    env.makeBin("Applovin", [env.makeBin("vs2", [b.projectItem])])]));
  env.select([a.projectItem, b.projectItem]);
  JSON.parse(RSZ_runResizeAPP()).results.forEach(r => assert.ok(!r.error, r.error));
  assert.deepStrictEqual(env.moves.map(m => m.bin), ["Applovin", "vs2"]);
  assert.deepStrictEqual(env.created, []);
});
