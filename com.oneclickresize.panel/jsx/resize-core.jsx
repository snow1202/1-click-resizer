var RSZ = (function () {
  var EPS = 0.02;
  var RATIOS = {
    "9-16": { w: 1080, h: 1920 },
    "4-5":  { w: 1080, h: 1350 },
    "1-1":  { w: 1080, h: 1080 },
    "2-3":  { w: 1080, h: 1620 },  // Pinterest (PIN) target only
    "16-9": { w: 1920, h: 1080 }   // landscape SOURCE only (-> 1:1), never a target
  };
  // The GG cross-resize set (a source in here produces the other two). 2-3 is
  // deliberately NOT in ORDER: it's a PIN-only target and must never be a GG
  // source or be picked by detectRatio.
  var ORDER = ["9-16", "4-5", "1-1"];
  // Every ratio detectRatio may report as a SOURCE: the GG set plus 16:9.
  var SOURCE_RATIOS = ["9-16", "4-5", "1-1", "16-9"];
  // Sources that can only become some of the targets. 16:9 footage at its own
  // scale fills a 1:1 frame (same 1080 height, sides cropped) but would leave
  // bars in a taller 4:5 / 9:16 frame, so it only ever produces 1:1.
  var SOURCE_LIMITS = { "16-9": ["1-1"] };
  // Internal ratio keys stay "9-16"; the name suffix uses the "x" style.
  var LABELS = { "9-16": "9x16", "4-5": "4x5", "1-1": "1x1", "2-3": "2x3", "16-9": "16x9" };
  // Every trailing ratio label we recognise when stripping (new + legacy dash
  // form), so re-resizing a file named either way swaps cleanly.
  var STRIP_SUFFIXES = ["9x16", "4x5", "1x1", "2x3", "16x9", "9-16", "4-5", "1-1", "2-3", "16-9"];
  // Platform tags appended after the ratio label, e.g. "... 4x5 GG".
  // "Mintegral"/"MTG" are stripped too, so a Mintegral copy re-resizes cleanly.
  var PLATFORM_TAGS = ["GG", "FB", "PIN", "Mintegral", "MTG"];
  // The tag a platform writes after the ratio label, when it isn't the key
  // itself: Mintegral files are named "… 4x5 Mintegral" (like "… Applovin").
  var PLATFORM_SUFFIX = { "MTG": "Mintegral" };
  // Which ratios each button may produce. The source's own ratio is always
  // dropped, so FB from a 1:1 source offers BOTH 9:16 and 4:5, while FB from
  // 9:16 offers only 4:5.
  var PLATFORM_TARGETS = {
    "GG":  ["9-16", "4-5", "1-1", "16-9"],   // Google (16-9 = landscape frame)
    "FB":  ["9-16", "4-5"],          // Facebook
    "PIN": ["2-3"],                  // Pinterest
    "MTG": ["4-5"],                  // Mintegral
    "APP": ["same"]                  // Applovin: a plain copy, whatever the size
  };

  // The "same" target keeps the source's own frame size: duplicate, rename, file.
  // It is not a ratio, so it works for any source (even an unrecognised one).
  var SAME_TARGET = "same";

  // Platforms where ticking the source's OWN ratio makes a plain copy (no
  // reframe, no layout) — e.g. GG on a 9:16 source with 9:16 ticked gives a
  // "… 9x16 GG" sequence filed in the Google bin, saving a manual copy.
  var PLATFORM_COPY_SAME = { "GG": true, "MTG": true };

  // A "16-9" target is not a reframe: it is a blank 1920×1080 sequence with
  // another output nested on V1/A1, fit to frame, so the editor can add side
  // images. PLATFORM_FRAME names the ratio nested inside — GG frames its 4:5.
  // (MTG builds its frame unconditionally, outside the target list.)
  var FRAME_TARGET = "16-9";
  var PLATFORM_FRAME = { "GG": "4-5" };

  function contains(arr, v) {
    if (!arr) { return false; }
    for (var i = 0; i < arr.length; i++) { if (arr[i] === v) { return true; } }
    return false;
  }

  function aspectOf(w, h) { return w / h; }

  function detectRatio(w, h) {
    if (!w || !h) { return null; }
    var a = aspectOf(w, h);
    var best = null;
    var bestDiff = EPS;
    for (var i = 0; i < SOURCE_RATIOS.length; i++) {
      var r = RATIOS[SOURCE_RATIOS[i]];
      var diff = Math.abs(aspectOf(r.w, r.h) - a);
      if (diff <= bestDiff) { bestDiff = diff; best = SOURCE_RATIOS[i]; }
    }
    return best;
  }

  function gcd(a, b) {
    a = Math.abs(a); b = Math.abs(b);
    while (b) { var t = a % b; a = b; b = t; }
    return a;
  }

  // A readable label for ANY frame size. This is DISPLAY ONLY and deliberately
  // separate from detectRatio: the panel should be able to tell you what a
  // sequence is even when it will never resize it (2:3 is the obvious case —
  // recognised here, but still not a GG/FB source). Named ratios keep their
  // familiar label; anything else is reduced (1920×1080 -> "16 : 9") or, when the
  // reduction is unwieldy, approximated with a small denominator.
  function describeRatio(w, h) {
    if (!(w > 0) || !(h > 0)) { return null; }
    var a = aspectOf(w, h);
    for (var key in RATIOS) {
      if (!RATIOS.hasOwnProperty(key)) { continue; }
      var r = RATIOS[key];
      if (Math.abs(aspectOf(r.w, r.h) - a) <= EPS) {
        return LABELS[key].replace("x", " : ");
      }
    }
    var g = gcd(w, h) || 1;
    var rw = w / g, rh = h / g;
    if (rw <= 64 && rh <= 64) { return rw + " : " + rh; }
    var bestN = 0, bestD = 1, bestErr = -1;
    for (var d = 1; d <= 32; d++) {
      var n = Math.round(a * d);
      if (n < 1) { continue; }
      var err = Math.abs(n / d - a);
      if (bestErr < 0 || err < bestErr) { bestErr = err; bestN = n; bestD = d; }
    }
    return "≈ " + bestN + " : " + bestD;
  }

  function otherRatios(label) {
    var out = [];
    for (var i = 0; i < ORDER.length; i++) {
      if (ORDER[i] !== label) { out.push(ORDER[i]); }
    }
    return out;
  }

  function rtrimSpaces(name) {
    while (name.length && name.charAt(name.length - 1) === " ") {
      name = name.substring(0, name.length - 1);
    }
    return name;
  }

  // Remove one trailing " " + token from `list` if present; return name unchanged
  // otherwise.
  function stripOneTrailing(name, list) {
    for (var i = 0; i < list.length; i++) {
      var suffix = " " + list[i];
      if (name.length >= suffix.length &&
          name.substring(name.length - suffix.length) === suffix) {
        return name.substring(0, name.length - suffix.length);
      }
    }
    return name;
  }

  // The ratios a run should actually create: the platform's set, minus the
  // source's own ratio, intersected with `wanted` (the ticked boxes). An empty
  // or missing `wanted` means "everything this platform offers". The source's
  // own ratio comes back only when it is explicitly ticked on a copy platform
  // (isCopy() tells the caller to duplicate it untouched).
  function targetsFor(platform, sourceRatio, wanted) {
    var base = PLATFORM_TARGETS[platform] || [];
    var limit = SOURCE_LIMITS[sourceRatio];
    var out = [];
    for (var i = 0; i < base.length; i++) {
      var t = base[i];
      // Limits cover the 9:16/4:5/1:1 family and the 16:9 frame — PIN's 2:3
      // takes any source.
      if (limit && (contains(ORDER, t) || t === FRAME_TARGET) && !contains(limit, t)) { continue; }
      if (t === FRAME_TARGET) {
        if (sourceRatio === FRAME_TARGET) { continue; }   // already landscape
        if (!(wanted && wanted.length)) { continue; }     // only when ticked, like copies
      } else if (t === sourceRatio && !(PLATFORM_COPY_SAME[platform] && wanted && contains(wanted, t))) { continue; }
      if (wanted && wanted.length && !contains(wanted, t)) { continue; }
      out.push(t);
    }
    // The frame needs its inner ratio: make it even if unticked, unless the
    // source already IS that ratio (then the source itself is nested).
    var inner = PLATFORM_FRAME[platform];
    if (inner && contains(out, FRAME_TARGET) && inner !== sourceRatio && !contains(out, inner)) {
      var withInner = [];
      for (var k = 0; k < out.length; k++) {
        if (out[k] === FRAME_TARGET) { withInner.push(inner); }
        withInner.push(out[k]);
      }
      out = withInner;
    }
    return out;
  }

  function isCopy(platform, sourceRatio, target) {
    if (target === SAME_TARGET) { return true; }
    return !!(PLATFORM_COPY_SAME[platform] && sourceRatio && target === sourceRatio && target !== FRAME_TARGET);
  }

  function isFrame(target) { return target === FRAME_TARGET; }

  // Strip a trailing "<ratio>" or "<ratio> <platform>" label so re-resizing (or
  // switching GG/FB/PIN) swaps cleanly. A platform tag (GG/PIN) is only stripped
  // when it sits right after a ratio label — so a real name ending in "GG"/"PIN"
  // (with no ratio before it) is left alone.
  function stripTrailingRatioLabel(name) {
    name = rtrimSpaces(name);
    var noPlatform = stripOneTrailing(name, PLATFORM_TAGS);
    if (noPlatform !== name) {
      var trimmed = rtrimSpaces(noPlatform);
      var noRatio = stripOneTrailing(trimmed, STRIP_SUFFIXES);
      if (noRatio !== trimmed) { return noRatio; } // matched "<ratio> <platform>"
      // platform tag without a preceding ratio label -> leave the name as-is
    }
    return stripOneTrailing(name, STRIP_SUFFIXES);
  }

  // targetLabel is an internal ratio key ("9-16"); the suffix uses LABELS.
  // platform (optional) appends a trailing tag, e.g. "GG" -> "... 4x5 GG".
  function buildName(originalName, targetLabel, platform) {
    if (platform === "MTG") { return mintegralName(originalName, targetLabel); }
    if (platform === "APP") { return applovinName(originalName); }
    var suffix = LABELS[targetLabel] || targetLabel;
    var out = stripTrailingRatioLabel(originalName) + " " + suffix;
    if (platform) { out += " " + (PLATFORM_SUFFIX[platform] || platform); }
    return out;
  }

  // Applovin: "<original name> Applovin", no ratio label. A "9x16 GG"-style label
  // on the source is replaced, and an existing "Applovin" is never doubled.
  function applovinName(originalName) {
    var s = stripTrailingRatioLabel(originalName).replace(/\s+applovin\s*$/i, "");
    return rtrimSpaces(s) + " Applovin";
  }

  // Scale percent that fits a w×h picture inside a fw×fh frame ("Fit to
  // Frame"): 1080×1350 in 1920×1080 -> 80.
  function fitScale(w, h, fw, fh) {
    if (!w || !h) { return 100; }
    return Math.round(Math.min(fw / w, fh / h) * 100000) / 1000;
  }

  function trimSpaces(s) { return String(s).replace(/^\s+|\s+$/g, ""); }

  // Mintegral's delivery rule: "M_<Brand>_<VideoID>_<WxH>", e.g.
  // "SoftyGrace v1.1 [c.ngoc.nguyen][tung.thanhnguyen]" -> "M_SoftyGrace_v1.1_1080x1350".
  // Brand = everything before the version token (spaces removed), Video ID =
  // the version token written as "v…" ("vid 22.0" -> "v22.0"); [credit] groups
  // and any words after the version are dropped.
  // An "M_…_WxH" name (re-running MTG) just swaps its size.
  function mintegralName(originalName, targetLabel) {
    var r = RATIOS[targetLabel];
    var size = r ? (r.w + "x" + r.h) : (LABELS[targetLabel] || targetLabel);
    var s = trimSpaces(stripTrailingRatioLabel(originalName));
    if (/^M_/.test(s)) {
      return s.replace(/_\d+x\d+$/, "").replace(/_vid(?=\d)/i, "_v") + "_" + size;
    }
    s = trimSpaces(s.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " "));
    var m = s.match(/(^|\s)v(?:id)?\s*(\d+(?:\.\d+)*)(?=\s|$)/i);
    if (!m) { return "M_" + s.replace(/\s+/g, "_") + "_" + size; }
    var at = m.index + m[1].length;
    var brand = trimSpaces(s.substring(0, at)).replace(/\s+/g, "");
    return "M_" + (brand ? brand + "_" : "") + "v" + m[2] + "_" + size;
  }

  // A clip is treated as a logo when its name contains any of these hints
  // (case-insensitive substring). The team names logo files like "logo",
  // "fav vid", "fav video" — "fav" covers all of those. Add more hints here to
  // teach the panel new naming conventions; keep them lowercase.
  var LOGO_NAME_HINTS = ["logo", "fav"];

  function isLogoName(name) {
    if (!name) { return false; }
    var n = String(name).toLowerCase();
    for (var i = 0; i < LOGO_NAME_HINTS.length; i++) {
      if (n.indexOf(LOGO_NAME_HINTS[i]) !== -1) { return true; }
    }
    return false;
  }

  // ---- platform bin routing ------------------------------------------------
  // The team files sequences as  Timeline/<Platform>/[vN/]<22x | v22>/…  .
  // Everything here is pure (works on plain {name, kids} trees) so the routing
  // rules are unit-tested; premiere.jsx only feeds it real bins and acts on it.

  // Top-level bin that holds every platform bin.
  var ROOT_BIN_NAMES = ["timeline", "timelines", "sequence", "sequences"];
  // Accepted names per platform: [full name, short tag, ...aliases]. Which of
  // the first two is used when a bin must be created follows the project's own
  // convention (see platformBinName).
  var PLATFORM_BIN_NAMES = {
    GG:  ["Google", "GG"],
    FB:  ["Facebook", "FB", "Meta"],
    PIN: ["Pinterest", "PIN"],
    MTG: ["Mintegral", "MTG"],
    APP: ["Applovin", "APP"]
  };

  function lc(s) { return String(s === undefined || s === null ? "" : s).toLowerCase().replace(/^\s+|\s+$/g, ""); }

  function isRootBinName(name) { return contains(ROOT_BIN_NAMES, lc(name)); }

  function isPlatformBinName(name, platform) {
    var names = PLATFORM_BIN_NAMES[platform] || [];
    for (var i = 0; i < names.length; i++) { if (lc(names[i]) === lc(name)) { return true; } }
    return false;
  }

  // Name for a NEW platform bin, matching how the project already names the
  // other platform bins beside it: "GG"/"FB" there -> "PIN"; "Google"/"Facebook"
  // -> "Pinterest". Full names when there is nothing to go by.
  function platformBinName(platform, siblingNames) {
    var nFull = 0, nShort = 0, p, i, k;
    for (i = 0; i < (siblingNames || []).length; i++) {
      for (p in PLATFORM_BIN_NAMES) {
        if (!PLATFORM_BIN_NAMES.hasOwnProperty(p)) { continue; }
        k = PLATFORM_BIN_NAMES[p];
        if (lc(k[0]) === lc(siblingNames[i])) { nFull++; }
        else if (lc(k[1]) === lc(siblingNames[i])) { nShort++; }
      }
    }
    return PLATFORM_BIN_NAMES[platform][nShort > nFull ? 1 : 0];
  }

  // "Veracomfort vid 22.0 [..]" -> 22, "Brand vid17.1" -> 17, "Promo v9.2" -> 9.
  // null when the name carries no version, so the caller keeps the old placement.
  function versionOf(name) {
    var s = String(name || "");
    var m = s.match(/(?:^|[^a-z0-9])v(?:id)?\s*(\d+)(?:\.\d+)?(?![a-z0-9])/i);
    return m ? parseInt(m[1], 10) : null;
  }

  // "22x" -> {n:22, style:"x"}, "v22" -> {n:22, style:"v"}, anything else -> null.
  function parseVersionBin(name) {
    var s = lc(name), m;
    if ((m = s.match(/^(\d+)\s*x$/))) { return { n: parseInt(m[1], 10), style: "x" }; }
    if ((m = s.match(/^v\s*(\d+)$/))) { return { n: parseInt(m[1], 10), style: "v" }; }
    return null;
  }

  function versionBinName(n, style) { return style === "v" ? ("v" + n) : (n + "x"); }

  function kidsOf(node) { return (node && node.kids) || []; }

  function hasVersionKids(node) {
    var k = kidsOf(node);
    for (var i = 0; i < k.length; i++) { if (parseVersionBin(k[i].name)) { return true; } }
    return false;
  }

  // Inside a platform bin, decide where version `n` belongs.
  //   Facebook/v1,v2,v3/{1x..23x}  -> the vN bins are CONTAINERS (they hold
  //   version bins). The "home" is the one holding the MOST version bins — that
  //   is the line still being developed; thinner ones are switched OFF.
  //   Google/{1x..20x}             -> Google itself is the home.
  // A home's existing version bins also fix the naming style (22x vs v22);
  // "v22" wins a tie and is the default when there is nothing to copy.
  // Returns { home, existing, name }: `existing` is the bin to reuse, otherwise
  // `name` is what to create inside `home`.
  function planVersionBin(platformNode, n) {
    var homes = [];
    function walk(node, depth) {
      var k = kidsOf(node), leaves = [], i;
      for (i = 0; i < k.length; i++) {
        if (parseVersionBin(k[i].name) && !hasVersionKids(k[i])) { leaves.push(k[i]); }
      }
      if (leaves.length) { homes.push({ node: node, leaves: leaves }); }
      if (depth >= 3) { return; }
      for (i = 0; i < k.length; i++) {
        if (!contains(leaves, k[i])) { walk(k[i], depth + 1); }
      }
    }
    walk(platformNode, 0);

    function maxOf(h) {
      var m = -1;
      for (var i = 0; i < h.leaves.length; i++) { m = Math.max(m, parseVersionBin(h.leaves[i].name).n); }
      return m;
    }
    // Active line first: most version bins, then the highest version reached.
    homes.sort(function (a, b) {
      return (b.leaves.length - a.leaves.length) || (maxOf(b) - maxOf(a));
    });

    for (var h = 0; h < homes.length; h++) {
      for (var l = 0; l < homes[h].leaves.length; l++) {
        if (parseVersionBin(homes[h].leaves[l].name).n === n) {
          return { home: homes[h].node, existing: homes[h].leaves[l], name: homes[h].leaves[l].name };
        }
      }
    }
    if (!homes.length) { return { home: platformNode, existing: null, name: versionBinName(n, "v") }; }

    var home = homes[0], v = 0, x = 0;
    for (var j = 0; j < home.leaves.length; j++) {
      if (parseVersionBin(home.leaves[j].name).style === "v") { v++; } else { x++; }
    }
    return { home: home.node, existing: null, name: versionBinName(n, x > v ? "x" : "v") };
  }

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

  return {
    RATIOS: RATIOS,
    ORDER: ORDER,
    LABELS: LABELS,
    detectRatio: detectRatio,
    otherRatios: otherRatios,
    describeRatio: describeRatio,
    stripTrailingRatioLabel: stripTrailingRatioLabel,
    buildName: buildName,
    mintegralName: mintegralName,
    applovinName: applovinName,
    fitScale: fitScale,
    isFrame: isFrame,
    FRAME_TARGET: FRAME_TARGET,
    SAME_TARGET: SAME_TARGET,
    PLATFORM_FRAME: PLATFORM_FRAME,
    clamp01: clamp01,
    PLATFORM_TAGS: PLATFORM_TAGS,
    PLATFORM_TARGETS: PLATFORM_TARGETS,
    PLATFORM_SUFFIX: PLATFORM_SUFFIX,
    PLATFORM_COPY_SAME: PLATFORM_COPY_SAME,
    SOURCE_RATIOS: SOURCE_RATIOS,
    SOURCE_LIMITS: SOURCE_LIMITS,
    isCopy: isCopy,
    targetsFor: targetsFor,
    LOGO_NAME_HINTS: LOGO_NAME_HINTS,
    isLogoName: isLogoName,
    ROOT_BIN_NAMES: ROOT_BIN_NAMES,
    PLATFORM_BIN_NAMES: PLATFORM_BIN_NAMES,
    isRootBinName: isRootBinName,
    isPlatformBinName: isPlatformBinName,
    versionOf: versionOf,
    parseVersionBin: parseVersionBin,
    versionBinName: versionBinName,
    platformBinName: platformBinName,
    planVersionBin: planVersionBin
  };
})();

if (typeof module !== "undefined" && module.exports) { module.exports = RSZ; }
