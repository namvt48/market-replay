// Offline port of named chart functions only. No page runtime, transport, timers or storage.
const EXTRA_DEFAULTS = {}, EXTRA_FIELDS = {};
Object.assign(EXTRA_DEFAULTS, {
  TV_LEVELS: { labels: true, style: "text", place: "last", gap: 50, textSize: 10, lineStyle: "dotted", colorMode: "theme", color: "#5b8def", alpha: 0.8, etfScale: true },
});
Object.assign(EXTRA_FIELDS, {
  TV_LEVELS: [{ section: "Lines" }, { k: "lineStyle", label: "Line style", type: "select", options: [["dotted", "Dotted"], ["dashed", "Dashed"], ["solid", "Solid"]] },
    { k: "colorMode", label: "Colour", type: "select", options: [["theme", "Ink (black on light, grey on dark)"], ["type", "By level type"], ["single", "One colour"]] }, { k: "color", label: "One colour", type: "color" },
    { k: "alpha", label: "Line opacity", type: "number", min: 0.1, max: 1, step: 0.05 },
    { section: "Labels" }, { k: "labels", label: "Show", type: "check" }, { k: "style", label: "Style", type: "select", options: [["text", "Plain text (future – ETF  names)"], ["box", "Boxed tag at the right edge"]], dep: "labels" },
    { k: "place", label: "Position", type: "select", options: [["last", "After the last bar"], ["edge", "Right edge"]], dep: "labels" }, { k: "gap", label: "Gap after the last bar (px)", type: "number", min: 0, max: 400, dep: "labels" },
    { k: "textSize", label: "Text size", type: "number", min: 8, max: 16, dep: "labels" }, { k: "etfScale", label: "ETF price scale beside the labels", type: "check" }],
});
EXTRA_DEFAULTS.TV_GEXHEAT = { metric: "gex", heat: true, minPct: 8, gamma: 0.7, alpha: 0.9, thick: 3, colorMode: "heat", posColor: "#22ab94", negColor: "#f23645", extendLast: true,
  profile: true, profW: 170, values: true, textColor: "#c1c1c1", curve: true, curveColor: "#3ddc84", curveW: 70, curveGap: 30, stamp: true };
EXTRA_FIELDS.TV_GEXHEAT = [{ section: "Data" }, { k: "metric", label: "Exposure", type: "select", options: [["gex", "Gamma (GEX)"], ["dex", "Delta (DEX)"], ["vex", "Vanna (VEX)"], ["cex", "Charm (CEX)"]] },
  { k: "minPct", label: "Hide strikes below (% of the largest)", type: "number", min: 0, max: 90 },
  { section: "Heatmap" }, { k: "heat", label: "Show bars over time", type: "check" }, { k: "colorMode", label: "Colours", type: "select", options: [["heat", "Heat (amber → yellow)"], ["sign", "By sign (positive / negative)"]] },
  { k: "posColor", label: "Positive", type: "color" }, { k: "negColor", label: "Negative", type: "color" }, { k: "thick", label: "Bar thickness (px)", type: "number", min: 1, max: 12 },
  { k: "gamma", label: "Contrast (gamma)", type: "number", min: 0.2, max: 3, step: 0.05 }, { k: "alpha", label: "Opacity", type: "number", min: 0.1, max: 1, step: 0.05 }, { k: "extendLast", label: "Last slice runs to the live bar", type: "check" },
  { section: "Profile (right)" }, { k: "profile", label: "Show the latest strike profile", type: "check" }, { k: "profW", label: "Width (px)", type: "number", min: 40, max: 500, dep: "profile" },
  { k: "values", label: "Strike values", type: "check" }, { k: "textColor", label: "Text colour", type: "color" },
  { section: "Curve" }, { k: "curve", label: "Cumulative exposure curve", type: "check" }, { k: "curveColor", label: "Colour", type: "color", dep: "curve" }, { k: "curveW", label: "Width (px)", type: "number", min: 20, max: 300, dep: "curve" },
  { k: "curveGap", label: "Gap to the profile (px)", type: "number", min: 0, max: 300, dep: "curve" }, { k: "stamp", label: "Source / time stamp", type: "check" }];
EXTRA_DEFAULTS.TV_GREEKS = { gex: true, dex: false, vex: false, cex: false, width: 160, gap: 10, margin: 6, maxThick: 14, minPct: 2, opacity: 0.85,
  posColor: "#6c6fe0", negColor: "#d4a83a", axisColor: "#8a8f98", labels: true, labelTop: 5, title: true };
EXTRA_FIELDS.TV_GREEKS = [{ section: "Greeks (one column each)" }, { k: "gex", label: "GEX (gamma)", type: "check" }, { k: "dex", label: "DEX (delta)", type: "check" },
  { k: "vex", label: "VEX (vanna)", type: "check" }, { k: "cex", label: "CEX (charm)", type: "check" },
  { section: "Look" }, { k: "posColor", label: "Positive (right)", type: "color" }, { k: "negColor", label: "Negative (left)", type: "color" }, { k: "opacity", label: "Opacity", type: "number", min: 0.1, max: 1, step: 0.05 },
  { k: "axisColor", label: "Zero line / title", type: "color" }, { k: "width", label: "Column width (px)", type: "number", min: 40, max: 600 }, { k: "gap", label: "Gap between columns (px)", type: "number", min: 0, max: 100 },
  { k: "margin", label: "Right margin (px)", type: "number", min: 0, max: 600 }, { k: "maxThick", label: "Max bar thickness (px)", type: "number", min: 2, max: 40 },
  { k: "minPct", label: "Hide strikes below (% of the largest)", type: "number", min: 0, max: 90 },
  { section: "Text" }, { k: "labels", label: "Values on the largest strikes", type: "check" }, { k: "labelTop", label: "How many", type: "number", min: 0, max: 50, dep: "labels" }, { k: "title", label: "Greek, ETF and time at the top", type: "check" }];
EXTRA_DEFAULTS.TV_PXGAMMA = { metric: "gex", top: 8, minPct: 6, alpha: 0.8, gamma: 0.8, thick: 1, extend: true, posColor: "#8b6cff", negColor: "#ff9a3c",
  cwColor: "#a78bfa", pwColor: "#ff9a3c", flipColor: "#9aa0a6", gcColor: "#8b6cff", gpColor: "#ff7a1a", dcColor: "#a78bfa", dpColor: "#ff9a3c", lineStyle: "dotted", lineWidth: 1, lineAlpha: 0.75,
  cw: true, pw: true, flip: true, gamma_c: true, gamma_p: true, dex_c: true, dex_p: true, tags: true };
EXTRA_FIELDS.TV_PXGAMMA = [{ section: "Blobs" }, { k: "metric", label: "Exposure", type: "select", options: [["gex", "Gamma (GEX)"], ["dex", "Delta (DEX)"], ["vex", "Vanna (VEX)"], ["cex", "Charm (CEX)"]] },
  { k: "top", label: "Strikes per slice (largest)", type: "number", min: 1, max: 40 }, { k: "minPct", label: "Hide below (% of the day's largest)", type: "number", min: 0, max: 90 },
  { k: "posColor", label: "Positive", type: "color" }, { k: "negColor", label: "Negative", type: "color" }, { k: "thick", label: "Height (× strike step)", type: "number", min: 0.3, max: 3, step: 0.1 },
  { k: "alpha", label: "Opacity", type: "number", min: 0.1, max: 1, step: 0.05 }, { k: "gamma", label: "Contrast (gamma)", type: "number", min: 0.2, max: 3, step: 0.05 }, { k: "extend", label: "Newest slice runs to the live bar", type: "check" },
  { section: "Walls (newest slice): line and tag colour" }, { k: "cw", label: "C WALL (call gamma)", type: "check" }, { k: "cwColor", label: "C WALL colour", type: "color", dep: "cw" },
  { k: "pw", label: "P WALL (put gamma)", type: "check" }, { k: "pwColor", label: "P WALL colour", type: "color", dep: "pw" },
  { k: "flip", label: "FLIP", type: "check" }, { k: "flipColor", label: "FLIP colour", type: "color", dep: "flip" },
  { k: "gamma_c", label: "GAMMA C (largest positive)", type: "check" }, { k: "gcColor", label: "GAMMA C colour", type: "color", dep: "gamma_c" },
  { k: "gamma_p", label: "GAMMA P (largest negative)", type: "check" }, { k: "gpColor", label: "GAMMA P colour", type: "color", dep: "gamma_p" },
  { k: "dex_c", label: "DEX C", type: "check" }, { k: "dcColor", label: "DEX C colour", type: "color", dep: "dex_c" },
  { k: "dex_p", label: "DEX P", type: "check" }, { k: "dpColor", label: "DEX P colour", type: "color", dep: "dex_p" },
  { section: "Lines" }, { k: "lineStyle", label: "Style", type: "select", options: [["dotted", "Dotted"], ["dashed", "Dashed"], ["solid", "Solid"]] },
  { k: "lineWidth", label: "Width (px)", type: "number", min: 1, max: 4 }, { k: "lineAlpha", label: "Opacity", type: "number", min: 0.1, max: 1, step: 0.05 }, { k: "tags", label: "Tags at the right", type: "check" }];
EXTRA_DEFAULTS.TV_IVWALL = { mode: "eod", dayTag: true, expiry: "0", second: false, expiry2: "2", fill: true, c1: "#f2c94c", c2: "#ff5c7a", alpha1: 0.07, alpha2: 0.04, width: 1, tags: true };
EXTRA_FIELDS.TV_IVWALL = [{ section: "Walls" }, { k: "mode", label: "Walls from", type: "select", options: [["eod", "EOD — the previous close, fixed per session"], ["live", "Live — this minute (Replay: the minute played)"]] }, { k: "dayTag", label: "Label each session", type: "check" }, { section: "Expiry" }, { k: "expiry", label: "Walls of", type: "select", options: [["0", "The nearest expiry"], ["1", "The next one"], ["2", "The 3rd"], ["3", "The 4th"], ["4", "The 5th"]] },
  { k: "second", label: "Also a second expiry (lines only)", type: "check" }, { k: "expiry2", label: "Second expiry", type: "select", options: [["1", "The next one"], ["2", "The 3rd"], ["3", "The 4th"], ["4", "The 5th"], ["5", "The 6th"]], dep: "second" },
  { section: "Look" }, { k: "fill", label: "Shade the zones", type: "check" }, { k: "c1", label: "±1σ colour", type: "color" }, { k: "alpha1", label: "±1σ zone opacity", type: "number", min: 0, max: 0.5, step: 0.01, dep: "fill" },
  { k: "c2", label: "±2σ colour", type: "color" }, { k: "alpha2", label: "1σ → 2σ zone opacity", type: "number", min: 0, max: 0.5, step: 0.01, dep: "fill" },
  { k: "width", label: "Line width (px)", type: "number", min: 1, max: 4 }, { k: "tags", label: "Tags at the right", type: "check" }];
EXTRA_DEFAULTS.TV_ATRAIN = { useHV: true, rthOnly: true, weekly: true, signals: true, mid: true, tags: true, upColor: "#e5484d", dnColor: "#30a46c", wkColor: "#4d8bf5", alpha: 0.16, wkAlpha: 0.05 };
EXTRA_FIELDS.TV_ATRAIN = [{ section: "Zones" }, { k: "useHV", label: "Zone = IV wall → HV wall (off: a thin band at the IV wall)", type: "check" },
  { k: "rthOnly", label: "Session open → close only (09:30–16:00 NY)", type: "check" }, { k: "weekly", label: "Weekly Normal Range", type: "check" },
  { k: "signals", label: "Signal: into the zone, then a close back outside", type: "check" }, { k: "mid", label: "Dotted IV line inside the zone", type: "check" }, { k: "tags", label: "Tags at the right", type: "check" },
  { section: "Look" }, { k: "upColor", label: "Upper zone", type: "color" }, { k: "dnColor", label: "Lower zone", type: "color" }, { k: "alpha", label: "Zone opacity", type: "number", min: 0, max: 0.6, step: 0.01 },
  { k: "wkColor", label: "Weekly range", type: "color" }, { k: "wkAlpha", label: "Weekly opacity", type: "number", min: 0, max: 0.3, step: 0.01, dep: "weekly" }];
EXTRA_DEFAULTS.TV_SMILE = { expiry: "0", compare: true, rich: true, fut: true, second: false, expiry2: "1", fitColor: "#a78bfa", richColor: "#ff6b5a", color2: "#4cc9f0" };
EXTRA_FIELDS.TV_SMILE = [{ section: "Expiry" }, { k: "expiry", label: "Smile of", type: "select", options: [["0", "The nearest (0DTE on a trading day)"], ["1", "The next one"], ["2", "The 3rd"], ["3", "The 4th"], ["4", "The 5th"], ["5", "The 6th"]] },
  { k: "second", label: "Compare with a second expiry", type: "check" }, { k: "expiry2", label: "Second expiry", type: "select", options: [["1", "The next one"], ["2", "The 3rd"], ["3", "The 4th"], ["5", "The 6th"], ["8", "The 9th"]], dep: "second" },
  { k: "compare", label: "The same expiry at the 09:30 open (dashed; green = IV higher now, red = lower)", type: "check" },
  { section: "Look" }, { k: "rich", label: "Rich / cheap strip", type: "check" }, { k: "fut", label: "Futures price under each strike", type: "check" },
  { k: "fitColor", label: "Fit", type: "color" }, { k: "color2", label: "Second expiry", type: "color", dep: "second" }];
EXTRA_DEFAULTS.TV_SMILEBOX = { expiry: "0", compare: true, corner: "tr", w: 340, h: 210, color: "#a78bfa" };
EXTRA_FIELDS.TV_SMILEBOX = [{ k: "expiry", label: "Smile of", type: "select", options: [["0", "The nearest (0DTE on a trading day)"], ["1", "The next one"], ["2", "The 3rd"], ["3", "The 4th"]] },
  { k: "compare", label: "Compare with the open (dashed, change hatched)", type: "check" },
  { k: "corner", label: "Corner", type: "select", options: [["tr", "Top right"], ["tl", "Top left"], ["br", "Bottom right"], ["bl", "Bottom left"]] },
  { k: "w", label: "Width (px)", type: "number", min: 240, max: 640 }, { k: "h", label: "Height (px)", type: "number", min: 150, max: 420 }, { k: "color", label: "Smile", type: "color" }];
Object.assign(EXTRA_DEFAULTS, {
  TV_HAU: { ladder: true, offset: 4, width: 160, thick: 4, std: true, stdColor: "#9699a5", shortColor: "#f23645", longColor: "#22ab94", values: true, textColor: "#c1c1c1", lines: true, flipColor: "#f5c542", labels: true },
  TV_OPTLV: { cw: true, pw: true, flip: true, pain: true, painN: 1, cwColor: "#22ab94", pwColor: "#f23645", flipColor: "#f5c542", painColor: "#a78bfa", width: 1.5, labels: true },
  TV_NETGEX: { dex: true, dexScale: 10 },
  TV_PREMFLOW: { callColor: "#22ab94", putColor: "#f23645", cum: true },
  TV_NETDRIFT: { net: true, upColor: "#22ab94", downColor: "#f23645", calls: false, puts: false },
  TV_GEXLV: { cw: true, pw: true, flip: true, cwColor: "#22ab94", pwColor: "#f23645", flipColor: "#f5c542", width: 2, extend: true, labels: true },
  TV_PREMSTRIKE: { side: "right", offset: 180, width: 140, thick: 4, callColor: "#22ab94", putColor: "#f23645", values: true, textColor: "#c1c1c1" },
});
Object.assign(EXTRA_FIELDS, {
  TV_HAU: [{ section: "Ladder (right)" }, { k: "ladder", label: "Show", type: "check" }, { k: "width", label: "Longest bar (px)", type: "number", min: 30, max: 500, dep: "ladder" }, { k: "offset", label: "Distance from the right edge (px)", type: "number", min: 0, max: 600, dep: "ladder" },
    { k: "thick", label: "Bar thickness (px)", type: "number", min: 1, max: 12, dep: "ladder" }, { k: "std", label: "Standard GEX as a thin line", type: "check", dep: "ladder" }, { k: "stdColor", label: "Standard GEX colour", type: "color", dep: "std" },
    { k: "values", label: "Values", type: "check" }, { k: "textColor", label: "Text colour", type: "color" },
    { section: "Colours" }, { k: "shortColor", label: "Dealers short gamma", type: "color" }, { k: "longColor", label: "Dealers long gamma", type: "color" },
    { section: "Lines" }, { k: "lines", label: "Hau flip / short / long", type: "check" }, { k: "flipColor", label: "Flip colour", type: "color", dep: "lines" }, { k: "labels", label: "Labels", type: "check", dep: "lines" }],
  TV_OPTLV: [{ section: "Levels" }, { k: "cw", label: "Call wall", type: "check" }, { k: "cwColor", label: "Call wall colour", type: "color", dep: "cw" }, { k: "pw", label: "Put wall", type: "check" }, { k: "pwColor", label: "Put wall colour", type: "color", dep: "pw" },
    { k: "flip", label: "Gamma flip", type: "check" }, { k: "flipColor", label: "Flip colour", type: "color", dep: "flip" },
    { k: "pain", label: "Max pain", type: "check" }, { k: "painN", label: "Nearest expiries", type: "number", min: 1, max: 6, dep: "pain" }, { k: "painColor", label: "Max pain colour", type: "color", dep: "pain" },
    { section: "Style" }, { k: "width", label: "Width", type: "number", min: 1, max: 4, step: 0.5 }, { k: "labels", label: "Labels", type: "check" }],
  TV_NETGEX: [{ k: "dex", label: "Show net DEX", type: "check" }, { k: "dexScale", label: "Divide DEX by (to share the scale)", type: "number", min: 1, max: 100, dep: "dex" }],
  TV_PREMFLOW: [{ k: "callColor", label: "Calls ahead", type: "color" }, { k: "putColor", label: "Puts ahead", type: "color" }, { k: "cum", label: "Running total line", type: "check" }],
  TV_NETDRIFT: [{ k: "net", label: "Calls − puts since 09:30 (area)", type: "check" }, { k: "upColor", label: "Calls ahead", type: "color", dep: "net" }, { k: "downColor", label: "Puts ahead", type: "color", dep: "net" },
    { k: "calls", label: "Call premium traded (line)", type: "check" }, { k: "puts", label: "Put premium traded (line)", type: "check" }],
  TV_GEXLV: [{ section: "Levels" }, { k: "cw", label: "Call wall", type: "check" }, { k: "cwColor", label: "Call wall colour", type: "color", dep: "cw" }, { k: "pw", label: "Put wall", type: "check" }, { k: "pwColor", label: "Put wall colour", type: "color", dep: "pw" },
    { k: "flip", label: "Gamma flip", type: "check" }, { k: "flipColor", label: "Flip colour", type: "color", dep: "flip" },
    { section: "Style" }, { k: "width", label: "Width", type: "number", min: 1, max: 5 }, { k: "extend", label: "Last level runs to the live bar", type: "check" }, { k: "labels", label: "Labels", type: "check" }],
  TV_PREMSTRIKE: [{ k: "side", label: "Side", type: "select", options: [["right", "Right"], ["left", "Left"]] }, { k: "offset", label: "Distance from the right edge (px)", type: "number", min: 0, max: 600 },
    { k: "width", label: "Longest bar (px)", type: "number", min: 30, max: 500 }, { k: "thick", label: "Bar thickness (px)", type: "number", min: 1, max: 12 },
    { k: "callColor", label: "Calls", type: "color" }, { k: "putColor", label: "Puts", type: "color" }, { k: "values", label: "Values", type: "check" }, { k: "textColor", label: "Text colour", type: "color", dep: "values" }],
});
EXTRA_DEFAULTS.TV_DARKPOOL = { minP: 1, bigP: 10, days: 2, rth: false, maxShow: 40, minR: 7, maxR: 18, opacity: 0.9, numbers: true, textColor: "#ffffff",
  askColor: "#2f7fe0", bidColor: "#4a4d55", midColor: "#7b5cc4", tags: true, tagColor: "#f5c542" };
EXTRA_FIELDS.TV_DARKPOOL = [{ section: "Prints" },
  { k: "minP", label: "Show prints from ($M)", type: "number", min: 0.1, max: 100, step: 0.1 }, { k: "maxShow", label: "Largest shown on screen", type: "number", min: 5, max: 300 },
  { k: "days", label: "Days back", type: "number", min: 1, max: 5 }, { k: "rth", label: "Regular hours only (09:30–16:00)", type: "check" },
  { section: "Bubbles" }, { k: "minR", label: "Smallest (px)", type: "number", min: 3, max: 20 }, { k: "maxR", label: "Largest (px)", type: "number", min: 6, max: 40 },
  { k: "opacity", label: "Opacity", type: "number", min: 0.1, max: 1, step: 0.05 }, { k: "numbers", label: "Premium inside", type: "check" }, { k: "textColor", label: "Text colour", type: "color", dep: "numbers" },
  { k: "askColor", label: "At the ask (bought)", type: "color" }, { k: "bidColor", label: "At the bid (sold)", type: "color" }, { k: "midColor", label: "Between", type: "color" },
  { section: "Big blocks" }, { k: "tags", label: "Tag the big blocks", type: "check" }, { k: "bigP", label: "Big block from ($M)", type: "number", min: 1, max: 500 }, { k: "tagColor", label: "Ring / tag colour", type: "color" }];
Object.assign(EXTRA_DEFAULTS, {
  TV_UWDRIFT: { days: 2, calls: true, puts: true, net: true, callColor: "#22ab94", putColor: "#f23645" },
  TV_UWFLOW: { days: 2, cum: true, callColor: "#22ab94", putColor: "#f23645" },
});
Object.assign(EXTRA_FIELDS, {
  TV_UWDRIFT: [{ section: "Show" }, { k: "calls", label: "Net calls (line)", type: "check" }, { k: "puts", label: "Net puts (line)", type: "check" }, { k: "net", label: "Calls − puts (bars)", type: "check" },
    { k: "days", label: "Sessions back", type: "number", min: 1, max: 5 }, { section: "Colours" }, { k: "callColor", label: "Bullish", type: "color" }, { k: "putColor", label: "Bearish", type: "color" }],
  TV_UWFLOW: [{ section: "Show" }, { k: "cum", label: "Running total (line)", type: "check" }, { k: "days", label: "Sessions back", type: "number", min: 1, max: 5 },
    { section: "Colours" }, { k: "callColor", label: "Bullish bars", type: "color" }, { k: "putColor", label: "Bearish bars", type: "color" }],
});
export { EXTRA_DEFAULTS as defaults, EXTRA_FIELDS as fields };
