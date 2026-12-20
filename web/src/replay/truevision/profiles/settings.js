// Vetted numeric and drawing expressions from the verified NQ browser capture.
// Static ESM only: no page bootstrap, global registration, network, DOM or dynamic evaluation.
const NODE_DEF = { nodes: false, nodeRules: "plan", nodeRowPts: 4, nodeHvnPct: 30, showShelf: true, shelfColor: "#b48cff", showHvn: true, showLvn: true, showLedge: true, nodeStyle: "zone", nodeAlpha: 0.18, nodeZoneMax: 5, ledgeColor: "#c792ff", nodeLedge: 50, nodeLedgeMass: 10, nodeNum: true, nodeExtend: false, nodeMax: 4, nodeFilter: "normal", nodeProm: 15, nodeSmooth: 2.5, nodeGap: 3, nodeDepth: 35, hvnColor: "#f5c542", lvnColor: "#26c6da" };
const NODE_FIELDS = [{ section: "HVN / LVN (high / low volume nodes)" }, { k: "nodes", label: "Show them", type: "check" },
  { k: "nodeRules", label: "Rules", type: "select", options: [["plan", "Orderflow plan (rows of N points, as the plan card and the 3D profile)"], ["shape", "Profile shape (noise filter below)"]] },
  { k: "nodeRowPts", label: "Plan: row size (points)", type: "number", min: 0.25, max: 100, step: 0.25 }, { k: "nodeHvnPct", label: "Plan: an HVN peaks at least at (% of the largest)", type: "number", min: 5, max: 90 },
  { k: "showHvn", label: "HVN", type: "check" }, { k: "showLvn", label: "LVN", type: "check" }, { k: "showLedge", label: "Ledge (heavy volume falling straight into thin; ▲ / ▼: the heavy side, *: strong, at an HVN)", type: "check" }, { k: "showShelf", label: "Shelf (plan: the flat heavy side of a strong ledge, a box)", type: "check" }, { k: "nodeStyle", label: "HVN / LVN drawn as", type: "select", options: [["zone", "A box"], ["line", "A line at its centre"]] }, { k: "nodeAlpha", label: "Box opacity", type: "number", min: 0, max: 1, step: 0.02 }, { k: "nodeZoneMax", label: "Box: tallest (% of the profile's height)", type: "number", min: 1, max: 50 }, { k: "nodeNum", label: "Their price", type: "check" }, { k: "nodeExtend", label: "Also across the chart", type: "check" },
  { k: "nodeMax", label: "Most of each kind", type: "number", min: 1, max: 20 }, { k: "nodeFilter", label: "Noise filter", type: "select", options: [["light", "Light: more nodes"], ["normal", "Normal"], ["strong", "Strong: only the clear ones"], ["custom", "My numbers (below)"]] },
  { k: "nodeProm", label: "My numbers: a peak stands out by (% of the tallest)", type: "number", min: 1, max: 80 }, { k: "nodeSmooth", label: "My numbers: smoothing (% of the profile's height)", type: "number", min: 0, max: 10, step: 0.5 },
  { k: "nodeGap", label: "My numbers: nodes at least this far apart (% of the height)", type: "number", min: 0, max: 30, step: 0.5 }, { k: "nodeDepth", label: "My numbers: a low is under its peaks by (%)", type: "number", min: 0, max: 95 }, { k: "nodeLedge", label: "My numbers: a ledge falls by (% of the volume beside it)", type: "number", min: 1, max: 95 }, { k: "nodeLedgeMass", label: "My numbers: the distribution behind a ledge holds (% of the volume)", type: "number", min: 0, max: 80 },
  { k: "hvnColor", label: "HVN colour", type: "color" }, { k: "lvnColor", label: "LVN colour", type: "color" }, { k: "ledgeColor", label: "Ledge colour", type: "color" }, { k: "shelfColor", label: "Shelf colour", type: "color" }];
export const PANELS = { TV_PANEL_VP: ["Panel: Volume Profile", "vp", "VP"], TV_PANEL_VP2: ["Panel: Volume Profile 2", "vp", "VP 2"], TV_PANEL_DP: ["Panel: Delta Profile", "dp", "DP"], TV_PANEL_DP2: ["Panel: Delta Profile 2", "dp", "DP 2"] };

export const defaults = {
  TV_TPO: { side: "left", session: "rth", period: 30, rowTicks: 0, days: 3, mode: "letters", charW: 7, color: "#5b8def", poc: true, pocColor: "#e05ad7", extendPoc: false, va: true, vaColor: "#a78bfa", ib: true, singles: true, open: true, labels: true, textColor: "#9699a5" },
  TV_HVN: { bin: 4, hvnK: 1.3, lvnK: 0.5, maxHvn: 8, maxLvn: 4, band: 1, alpha: 0.12, labels: true, hvnColor: "#5b8def", lvnColor: "#f5a623" },
  TV_DYN: { period: "auto", levels: 1, va: 70, showVa: true },
};
const PERIOD_OPTS = [["auto", "Follow ETH / RTH button"], ["eth", "Day (ETH from 18:00)"], ["rth", "RTH 09:30–16:00"], ["week", "Week"]];
export const fields = {
  TV_TPO: [{ section: "Common" }, { k: "session", label: "Session", type: "select", options: [["rth", "RTH 09:30–16:00"], ["eth", "ETH (whole Globex day)"]] }, { k: "period", label: "Period (minutes per letter)", type: "number", min: 5, max: 240 },
    { k: "rowTicks", label: "Row size (ticks, 0 = auto)", type: "number", min: 0, max: 400 }, { k: "days", label: "Sessions shown", type: "number", min: 1, max: 20 },
    { section: "Profile" }, { k: "side", label: "Placement", type: "select", options: [["left", "Left (from the session's start)"], ["right", "Right (from the session's end, facing a profile on the left)"]] }, { k: "mode", label: "Visualization", type: "select", options: [["letters", "Letters"], ["blocks", "Blocks"]] }, { k: "charW", label: "Letter width (px)", type: "number", min: 3, max: 16 }, { k: "color", label: "Profile colour", type: "color" }, { k: "textColor", label: "Text colour", type: "color" },
    { section: "POC" }, { k: "poc", label: "Show", type: "check" }, { k: "pocColor", label: "Colour", type: "color", dep: "poc" }, { k: "extendPoc", label: "Extend to the right", type: "check", dep: "poc" },
    { section: "Value area" }, { k: "va", label: "Show (70 % of TPOs)", type: "check" }, { k: "vaColor", label: "Colour", type: "color", dep: "va" },
    { section: "Other" }, { k: "ib", label: "Initial balance (first hour)", type: "check" }, { k: "singles", label: "Single prints", type: "check" }, { k: "open", label: "Open marker", type: "check" }, { k: "labels", label: "POC / VA values", type: "check" }],

  TV_HVN: [{ section: "Nodes" }, { k: "bin", label: "Price bin (ticks)", type: "number", min: 1, max: 40 }, { k: "hvnK", label: "HVN: at least × average", type: "number", min: 1, max: 5, step: 0.1 },
    { k: "lvnK", label: "LVN: at most × average", type: "number", min: 0.05, max: 1, step: 0.05 }, { k: "maxHvn", label: "Most HVNs", type: "number", min: 0, max: 30 },
    { k: "maxLvn", label: "Most LVNs", type: "number", min: 0, max: 30 },
    { section: "Style" }, { k: "band", label: "Band height (bins)", type: "number", min: 0.2, max: 5, step: 0.1 }, { k: "alpha", label: "Opacity", type: "number", min: 0.02, max: 0.6, step: 0.02 },
    { k: "labels", label: "Labels", type: "check" }, { k: "hvnColor", label: "HVN", type: "color" }, { k: "lvnColor", label: "LVN", type: "color" }],
  TV_DYN: [{ k: "period", label: "Period", type: "select", options: PERIOD_OPTS }, { k: "levels", label: "Price levels merged (ticks)", type: "number", min: 1, max: 50 }, { k: "va", label: "Value area (%)", type: "number", min: 10, max: 95 }, { k: "showVa", label: "VAH / VAL", type: "check" }],
};
defaults.TV_PROFILE = { range: "session", style: "total", side: "left", width: 22, rowTicks: 1, vaPct: 70, sessionsMax: 10, sessionBox: true,
  vaColor: "#5b8def", outColor: "#7a7f8c", vaAlpha: 0.55, outAlpha: 0.22, buyColor: "#3ad86a", sellColor: "#9b5cff", gradient: false, outline: false, outlineColor: "#c1c1c1",
  ...NODE_DEF, deltaSide: "other", deepRows: 10, deltaW: 110, deltaLabels: 6, pocBar: false, poc: true, pocColor: "#f23645", pocWidth: 2, pocStyle: "solid", pocExtend: "chart", naked: true, nDays: 5, deltaText: false, dpoc: true, dpocColor: "#ffb74d", dpocWidth: 1,
  showVa: true, vaLineColor: "#d0d0d8", vaStyle: "dotted", vaExtend: true, labels: true, labelSide: "left", labelSize: 10, sessMode: "chart", tFrom: "09:30", tTo: "16:00", tag: "" };
fields.TV_PROFILE = [
  { section: "Data" }, { k: "range", label: "Profile of", type: "select", options: [["session", "The current session"], ["sessions", "Every session / day (at its start)"], ["week", "Every week"], ["month", "Every month"], ["ndays", "The last N days (one profile)"], ["custom", "A custom time each day (below)"], ["visible", "The visible range"]] },
  { k: "sessMode", label: "Session", type: "select", options: [["chart", "Follow the chart's ETH / RTH"], ["eth", "Globex (ETH, the whole day)"], ["rth", "RTH 09:30–16:00"]] },
  { k: "nDays", label: "N days (the last N days)", type: "number", min: 1, max: 60 },
  { k: "tFrom", label: "Custom time: from (New York, HH:MM)" }, { k: "tTo", label: "Custom time: to (New York, HH:MM; past midnight is fine)" },
  { k: "rowTicks", label: "Row size (ticks)", type: "number", min: 1, max: 100 }, { k: "vaPct", label: "Value area (% of volume)", type: "number", min: 10, max: 99 },
  { k: "sessionsMax", label: "Profiles shown (every session / week / month)", type: "number", min: 1, max: 60 }, { k: "sessionBox", label: "Session start lines", type: "check" },
  { section: "Look" }, { k: "style", label: "Style", type: "select", options: [["total", "Total volume"], ["bidask", "Bid / ask split"], ["delta", "Delta"], ["deep", "Deep (volume + delta nodes)"], ["deepnodes", "Deep + HVN / LVN"]] },
  { k: "side", label: "Placement", type: "select", options: [["left", "Left"], ["right", "Right"]] }, { k: "width", label: "Width (% of the chart / session)", type: "number", min: 3, max: 90 },
  { k: "deltaSide", label: "Deep: delta", type: "select", options: [["other", "On the other side of the volume"], ["same", "Over the volume"]] }, { k: "deepRows", label: "Deep: ticks per row (0 = by the zoom; Row size above 1 wins)", type: "number", min: 0, max: 1000 }, { k: "deltaW", label: "Deep: delta node width (px)", type: "number", min: 20, max: 400 }, { k: "deltaLabels", label: "Deep: label the N largest deltas", type: "number", min: 0, max: 50 },
  { k: "deltaText", label: "Delta value beside every row", type: "check" }, { k: "gradient", label: "Shade by volume", type: "check" }, { k: "outline", label: "Outline", type: "check" }, { k: "outlineColor", label: "Outline colour", type: "color", dep: "outline" },
  { section: "Colours" }, { type: "multi", label: "Value area · outside", items: [{ k: "vaColor", type: "color" }, { k: "outColor", type: "color" }] },
  { k: "vaAlpha", label: "Value area opacity", type: "number", min: 0.05, max: 1, step: 0.05 }, { k: "outAlpha", label: "Outside opacity", type: "number", min: 0.02, max: 1, step: 0.02 },
  { type: "multi", label: "Buy · sell (bid / ask, delta)", items: [{ k: "buyColor", type: "color" }, { k: "sellColor", type: "color" }] },
  { section: "Lines" }, { type: "multi", label: "POC", items: [{ k: "poc", type: "check", label: "" }, { k: "pocColor", type: "color" }, { k: "pocWidth", type: "number", min: 1, max: 5 }, { k: "pocStyle", type: "select", options: [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] }] },
  { k: "pocExtend", label: "Extend POC", type: "select", options: [["profile", "No (as wide as the profile)"], ["right", "To the right edge"], ["chart", "Across the chart"]] }, { k: "pocBar", label: "Highlight the POC row", type: "check" },
  { k: "naked", label: "Every period: an extended POC stops where price comes back to it (naked POC)", type: "check" },
  { type: "multi", label: "Developing POC", items: [{ k: "dpoc", type: "check", label: "" }, { k: "dpocColor", type: "color" }, { k: "dpocWidth", type: "number", min: 1, max: 4 }] },
  { type: "multi", label: "VAH / VAL", items: [{ k: "showVa", type: "check", label: "" }, { k: "vaLineColor", type: "color" }, { k: "vaStyle", type: "select", options: [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] }] },
  { k: "vaExtend", label: "VAH / VAL across the chart", type: "check" }, { k: "labels", label: "Labels", type: "check" }, { k: "labelSide", label: "Labels at the", type: "select", options: [["left", "Left end"], ["right", "Right end"]], dep: "labels" }, { k: "labelSize", label: "Label size", type: "number", min: 8, max: 16 },
  { k: "tag", label: "Label prefix (e.g. RTH, Globex)" }, ...NODE_FIELDS];
// the second profile: the same settings, its own values — RTH in pink by default, to set beside a Globex one
defaults.TV_PROFILE2 = { ...defaults.TV_PROFILE, range: "sessions", sessMode: "rth", tag: "RTH", vaColor: "#e0457b", outColor: "#8a3a5c", pocColor: "#ff4d8d", vaLineColor: "#e0457b", sessionBox: false };
const FE_COMMON = { maxLegs: 25, showDev: true, mode: "total", rowTicks: 1, widthPct: 70, rowVals: true, anchorLeft: true, anchorMaxPct: 35, opacity: 55, gradient: false, outline: false, outlineColor: "#c8cdd7",
  poc: true, pocColor: "#E06E47", pocWidth: 2, pocExt: "range", pocLabel: true, labels: true, showVa: true, vaPct: 68, vaLines: true, vaExt: "range", vaColors: true, vaIn: "#C267D1", vaOut: "#6E7382", outAlpha: 0.62,
  lvnOn: true, lvnColor: "#8C9797", lvnAlpha: 0.20, lvnExt: "touch",
  ledgeOn: true, ledgeStrongOnly: false, ledgeClosedOnly: false, ledgeStyle: "dashed", ledgeStrongStyle: "solid", ledgeExt: "none", ledgeBand: 2, ledgeColor: "#FFD43B", ledgeAlpha: 0.21, ledgeStrong: "#FFD43B", ledgeStrongAlpha: 0.26,
  profColor: "#0C7EC5", bidColor: "#EB5757", askColor: "#26C281", devInfo: "delta" };
defaults.TV_FE_RANGE = { ...FE_COMMON, period: "week", tFrom: "09:30", tTo: "16:00" };
defaults.TV_FE_SWING = { ...FE_COMMON, swingLen: 50, maxLegs: 40, rowTicks: 2, widthPct: 60, rowVals: false, outline: true, opacity: 20, pocExt: "range", pocLabel: false, vaLines: false, vaColors: false,
  lvnColor: "#FFD666", lvnAlpha: 0.14, ledgeStrongOnly: true, ledgeExt: "touch", ledgeClosedOnly: true, ledgeColor: "#78BEFF", ledgeAlpha: 0.78, ledgeStrong: "#D8B23A", ledgeStrongAlpha: 0.92,
  upColor: "#37ABF1", downColor: "#8C9797", devColor: "#C8CDD7", bidColor: "#FFFFFF", askColor: "#00A0FF", devInfo: "full", zigzag: false };

const FE_EXT = [["none", "Profile only"], ["range", "Across its period / leg"], ["touch", "Until price comes back"], ["chart", "To the right edge"]];
const FE_FIELDS_LOOK = [
  { section: "Profile" }, { k: "mode", label: "Mode", type: "select", options: [["total", "Volume"], ["bidask", "Bid / ask"], ["delta", "Delta"]] },
  { k: "rowTicks", label: "Row size (ticks)", type: "number", min: 1, max: 100 }, { k: "widthPct", label: "Width (% of its period)", type: "number", min: 5, max: 100 },
  { k: "anchorLeft", label: "Anchored at its start (left)", type: "check" }, { k: "anchorMaxPct", label: "Max width (% of the chart)", type: "number", min: 5, max: 100 },
  { k: "opacity", label: "Opacity (%)", type: "number", min: 5, max: 100 }, { k: "rowVals", label: "Row volumes", type: "check" }, { k: "gradient", label: "Shade by volume", type: "check" },
  { type: "multi", label: "Outline", items: [{ k: "outline", type: "check", label: "" }, { k: "outlineColor", type: "color" }] },
  { k: "showDev", label: "The developing one", type: "check" }, { k: "devInfo", label: "Developing: numbers", type: "select", options: [["off", "None"], ["delta", "Delta"], ["full", "Volume · delta · POC"]] },
  { section: "POC / value area" }, { type: "multi", label: "POC", items: [{ k: "poc", type: "check", label: "" }, { k: "pocColor", type: "color" }, { k: "pocWidth", type: "number", min: 1, max: 5 }] },
  { k: "pocExt", label: "POC extends", type: "select", options: FE_EXT }, { k: "pocLabel", label: "Price labels", type: "check" },
  { k: "showVa", label: "Value area", type: "check" }, { k: "vaPct", label: "Value area (%)", type: "number", min: 10, max: 99 }, { k: "vaLines", label: "VAH / VAL lines", type: "check" }, { k: "vaExt", label: "VAH / VAL extend", type: "select", options: FE_EXT },
  { k: "vaColors", label: "Colour by value area (else the profile / leg colour)", type: "check" },
  { type: "multi", label: "Inside · outside", items: [{ k: "vaIn", type: "color" }, { k: "vaOut", type: "color" }] }, { k: "outAlpha", label: "Outside opacity (× the profile's)", type: "number", min: 0.05, max: 1, step: 0.05 },
  { type: "multi", label: "Bid · ask", items: [{ k: "bidColor", type: "color" }, { k: "askColor", type: "color" }] },
  { section: "LVN zones" }, { type: "multi", label: "LVN", items: [{ k: "lvnOn", type: "check", label: "" }, { k: "lvnColor", type: "color" }] }, { k: "lvnAlpha", label: "LVN opacity", type: "number", min: 0.02, max: 1, step: 0.02 },
  { k: "lvnExt", label: "LVN extends", type: "select", options: FE_EXT },
  { section: "Ledges" }, { k: "ledgeOn", label: "Ledges", type: "check" }, { k: "ledgeStrongOnly", label: "Strong ones only (drop ≥ 50 % and ≥ 30 % of the local peak)", type: "check" }, { k: "ledgeClosedOnly", label: "Closed profiles only", type: "check" },
  { k: "ledgeExt", label: "Ledges extend", type: "select", options: FE_EXT }, { k: "ledgeBand", label: "Band (ticks of rows)", type: "number", min: 0, max: 20 },
  { type: "multi", label: "Ledge", items: [{ k: "ledgeColor", type: "color" }, { k: "ledgeStyle", type: "select", options: [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] }] }, { k: "ledgeAlpha", label: "Ledge opacity", type: "number", min: 0.05, max: 1, step: 0.05 },
  { type: "multi", label: "Strong ledge", items: [{ k: "ledgeStrong", type: "color" }, { k: "ledgeStrongStyle", type: "select", options: [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] }] }, { k: "ledgeStrongAlpha", label: "Strong ledge opacity", type: "number", min: 0.05, max: 1, step: 0.05 }];
fields.TV_FE_RANGE = [{ section: "Range" },
  { k: "period", label: "Period", type: "select", options: [["week", "Weekly"], ["daily", "Daily (18:00 session)"], ["rth", "RTH 09:30–16:00"], ["ovn", "Overnight 18:00–09:30"], ["h4", "4 hours"], ["month", "Monthly"], ["custom", "Custom time (below)"]] },
  { k: "tFrom", label: "Custom: from (New York, HH:MM)" }, { k: "tTo", label: "Custom: to (New York, HH:MM)" }, { k: "maxLegs", label: "Profiles shown", type: "number", min: 1, max: 100 },
  { k: "profColor", label: "Profile colour (with value-area colours off)", type: "color" }, ...FE_FIELDS_LOOK];
fields.TV_FE_SWING = [{ section: "Swing" }, { k: "swingLen", label: "Swing length (bars)", type: "number", min: 3, max: 500 }, { k: "maxLegs", label: "Legs shown", type: "number", min: 1, max: 100 },
  { type: "multi", label: "Up · down · developing", items: [{ k: "upColor", type: "color" }, { k: "downColor", type: "color" }, { k: "devColor", type: "color" }] }, { k: "zigzag", label: "Zigzag line", type: "check" }, ...FE_FIELDS_LOOK];
for (const [id, [,kind]] of Object.entries(PANELS)) {
  defaults[id] = { period: id.endsWith("2") ? "week" : "session", sessMode: "chart", nDays: 5, side: "right", width: kind === "vp" ? 150 : 110, rowMode: "fixed", rowTicks: 10, vaPct: 70, values: true, ...NODE_DEF, bgMode: "chart", bgColor: "#000000", vaLines: kind === "vp", vaNum: true, vaOnChart: false, vaLineColor: "#d0d0d8", vaLineStyle: "dashed", vaLineWidth: 1,
    vaColor: "#1f8fc4", outColor: "#4a7680", pocColor: "#d81ed8", posColor: "#7cb87c", negColor: "#cdb1b1" };
  fields[id] = [
    { section: "Data" }, { k: "period", label: "Profile of", type: "select", options: [["session", "The current session"], ["week", "This week"], ["month", "This month"], ["ndays", "The last N days"], ["all", "All the bars loaded"], ["visible", "The bars on screen"]] },
    { k: "sessMode", label: "Session", type: "select", options: [["chart", "Follow the chart's ETH / RTH"], ["eth", "Globex (ETH, the whole day)"], ["rth", "RTH 09:30–16:00"]] },
    { k: "nDays", label: "N days (the last N days)", type: "number", min: 1, max: 60 }, { k: "rowMode", label: "Row size", type: "select", options: [["fixed", "Fixed ticks"], ["auto", "Auto: follows the zoom"]] }, { k: "rowTicks", label: "Ticks per row (fixed)", type: "number", min: 1, max: 1000 }, { k: "vaPct", label: "Value area (% of volume)", type: "number", min: 10, max: 99 },
    { section: "Look" }, { k: "side", label: "Placement", type: "select", options: [["right", "Right of the chart"], ["left", "Left of the chart"]] }, { k: "width", label: "Width (px)", type: "number", min: 40, max: 400 }, { k: "values", label: "Values on tall rows", type: "check" }, { k: "bgMode", label: "Background", type: "select", options: [["chart", "Same as the chart"], ["custom", "My colour"], ["none", "None"]] }, { k: "bgColor", label: "Background colour (My colour)", type: "color" },
    ...(kind === "vp" ? [{ k: "vaColor", label: "Value area", type: "color" }, { k: "outColor", label: "Outside the value area", type: "color" }] : [{ k: "posColor", label: "Positive delta", type: "color" }, { k: "negColor", label: "Negative delta", type: "color" }]),
    { k: "pocColor", label: "POC", type: "color" },
    { section: "VAH / VAL lines" }, { k: "vaLines", label: "Show the lines", type: "check" }, { k: "vaNum", label: "Their price", type: "check" }, { k: "vaOnChart", label: "Also across the chart", type: "check" },
    { k: "vaLineColor", label: "Colour", type: "color" }, { k: "vaLineStyle", label: "Style", type: "select", options: [["dashed", "Dashed"], ["dotted", "Dotted"], ["solid", "Solid"]] }, { k: "vaLineWidth", label: "Width (px)", type: "number", min: 1, max: 5 }, ...NODE_FIELDS];
}

fields.TV_PROFILE2=fields.TV_PROFILE;
