// Declarative settings only; source paths: deep.js, atas.js, qt.js and pine.js.
import {irwpDefaults,po3Defaults,PO3_LEVELS,PO3_FILLS} from './pine-data.js'
const N=(k,label,min,max,step)=>({k,label,type:'number',min,max,step});const SEL=(k,label,options)=>({k,label,type:'select',options});const C=(k,label)=>({k,label,type:'color'}),F=(k,label)=>({k,label,type:'check'});
const EMA5=[1,2,3,4,5];
const MA_TYPES = [["sma", "Simple"], ["ema", "Exponential"], ["wma", "Weighted"]];
const UPDN = { upColor: "#22ab94", downColor: "#f23645" };
const STYLE_OPTS = [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]];
const PERIOD_OPTS = [["auto", "Follow ETH / RTH button"], ["eth", "Day (ETH from 18:00)"], ["rth", "RTH 09:30–16:00"], ["week", "Week"]];
const SIZES3 = [3, 9, 27, 81, 243, 729, 2187, 6561, 19683, 59049].map(n => [n, String(n)]);
const TFS6 = [[5, "5m"], [15, "15m"], [30, "30m"], [60, "1H"], [240, "4H"], [1440, "1D"], [10080, "1W"]];
export const defaults = {TV_IRWP:irwpDefaults,TV_PO3:po3Defaults,
  DC_ADR: { len: 10, font: 11, align: "right", bg: "#2e2e2e", textColor: "#ffffff", upColor: "#26a69a", downColor: "#ef5350" },
  DC_VWAPENV: { mode: "sd", b1: true, m1: 1, b2: true, m2: 2, b3: false, m3: 3 },
  DC_REGCH: { midColor: "#f5c542", bandColor: "#5b8def" },
  DC_ZIGZAG: { mode: "ticks", val: 20, width: 1.5, labels: false, ...UPDN },
  TV_EMA5: { on1: true, len1: 9, color1: "#f5c542", on2: true, len2: 21, color2: "#42a5f5", on3: true, len3: 50, color3: "#ab47bc", on4: false, len4: 100, color4: "#26a69a", on5: false, len5: 200, color5: "#ef5350", width: 1.4, labels: false },
  TV_VWAP: { period: "auto", src: "hlc3", days: 0, b1: true, m1: 1, b2: true, m2: 2, b3: true, m3: 3,
    cv: "#e6e9ef", wv: 1.6, stv: "solid", c1: "#5b8def", w1: 1, st1: "dashed", c2: "#a78bfa", w2: 1, st2: "dashed", c3: "#f0a14a", w3: 1, st3: "dashed" },
VOL: { mode: "delta", round: true, gradient: true, gap: true, ma: true, maType: "sma", spikes: true, spike: 2, buyColor: "#2fd36b", sellColor: "#9b5cff", spikeColor: "#f5c542" },
};
export const fields = {
  TV_VWAP: [{ section: "Calculation" }, { k: "period", label: "Period", type: "select", options: PERIOD_OPTS }, { k: "src", label: "Price", type: "select", options: [["hlc3", "(H+L+C)/3"], ["ohlc4", "(O+H+L+C)/4"], ["close", "Close"]] },
    { k: "days", label: "History: last N periods (1 = today only, 0 = all)", type: "number", min: 0, max: 60 },
    { section: "Style" }, ...[["v", "VWAP"], ["1", "Band 1"], ["2", "Band 2"], ["3", "Band 3"]].map(([w, n]) => ({ type: "multi", label: n, items: [{ k: "c" + w, type: "color" }, { k: "w" + w, type: "select", options: [[1, "1px"], [1.6, "1.6px"], [2, "2px"], [3, "3px"]] }, { k: "st" + w, type: "select", options: [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] }] })),
    { section: "Bands (standard deviations)" }, { k: "b1", label: "Band 1 (±1σ)", type: "check" }, { k: "m1", label: "Band 1 ×", type: "number", min: 0.1, max: 5, step: 0.1, dep: "b1" },
    { k: "b2", label: "Band 2 (±2σ)", type: "check" }, { k: "m2", label: "Band 2 ×", type: "number", min: 0.1, max: 5, step: 0.1, dep: "b2" }, { k: "b3", label: "Band 3 (±3σ)", type: "check" }, { k: "m3", label: "Band 3 ×", type: "number", min: 0.1, max: 6, step: 0.1, dep: "b3" }],
  TV_EMA5: [...EMA5.flatMap(i => [{ section: `EMA ${i}` }, F("on" + i, "Show"), N("len" + i, "Length", 1, 2000), C("color" + i, "Colour")]), { section: "Lines" }, N("width", "Width", 0.5, 4, 0.1), F("labels", "Length at the end of each line")],
  DC_ADR: [N("len", "Days", 2, 20), N("font", "Font size", 8, 18), SEL("align", "Label", [["right", "Right"], ["left", "Left"]]), C("bg", "Label background"), C("textColor", "Label text"), C("upColor", "Up target"), C("downColor", "Down target")],
  DC_VWAPENV: [SEL("mode", "Bands", [["sd", "Standard deviations"], ["pct", "Percent of price"]]), F("b1", "Band 1"), N("m1", "Band 1 ×", 0.1, 10, 0.1), F("b2", "Band 2"), N("m2", "Band 2 ×", 0.1, 10, 0.1), F("b3", "Band 3"), N("m3", "Band 3 ×", 0.1, 10, 0.1)],
  DC_REGCH: [C("midColor", "Regression line"), C("bandColor", "Bands")],
  DC_ZIGZAG: [SEL("mode", "Reversal", [["ticks", "Ticks"], ["pct", "Percent"]]), N("val", "Reversal value", 0.05, 1000, 0.05), N("width", "Line width", 1, 4, 0.5), F("labels", "Price labels"), C("upColor", "Up leg"), C("downColor", "Down leg")],
VOL: [SEL("mode", "Colour", [["delta", "By delta (who led the bar)"], ["split", "Buy / sell stacked"], ["candle", "By candle (up / down)"]]),
  F("round", "Rounded bars"), F("gradient", "Gradient fill"), F("gap", "Gap between bars"),
  F("ma", "Moving average"), SEL("maType", "Average type", MA_TYPES), F("spikes", "Mark spikes"), N("spike", "Spike: ≥ × the average", 1.2, 10, 0.1),
  C("buyColor", "Buy / up"), C("sellColor", "Sell / down"), C("spikeColor", "Spike outline")],
};
fields.TV_IRWP = [{ section: "HTF candles" }, ...[1, 2, 3, 4, 5, 6].map(j => ({ type: "multi", label: `HTF ${j}`, items: [{ k: `htf${j}`, type: "check", label: "" }, { k: `htf${j}tf`, type: "select", options: TFS6 }, { k: `htf${j}n`, type: "number", min: 1, max: 40 }] })),
  { k: "maxSets", label: "Limit to the next HTFs only", type: "number", min: 1, max: 6 },
  { k: "fitScale", label: "Fit HTF candles in the price scale", type: "select", options: [["intraday", "Intraday HTFs (up to 4H)"], ["all", "All, days and weeks too"], ["off", "Off"]] }, { k: "dailyOpen", label: "Daily candle opens at", type: "select", options: ["Midnight", "8:30", "9:30", "18:00"].map(x => [x, x]) },
  { section: "Candle style" }, { type: "multi", label: "Body (bull · bear)", items: [{ k: "bullBody", type: "color" }, { k: "bearBody", type: "color" }] }, { type: "multi", label: "Borders", items: [{ k: "bullBorder", type: "color" }, { k: "bearBorder", type: "color" }] },
  { type: "multi", label: "Wick", items: [{ k: "bullWick", type: "color" }, { k: "bearWick", type: "color" }] }, { k: "place", label: "Position", type: "select", options: [["last", "After the last bar"], ["edge", "Right edge"]] },
  { k: "offset", label: "Padding from current candles", type: "number", min: 0, max: 60 }, { k: "space", label: "Space between candles", type: "number", min: 1, max: 4 }, { k: "setGap", label: "Space between timeframes", type: "number", min: 1, max: 10 }, { k: "width", label: "Candle width", type: "number", min: 1, max: 4 },
  { section: "HTF labels" }, { type: "multi", label: "HTF label", items: [{ k: "label", type: "check", label: "" }, { k: "labelColor", type: "color" }, { k: "labelSize", type: "number", min: 8, max: 28 }] },
  { k: "labelAt", label: "Label positions", type: "select", options: ["Both", "Top", "Bottom"].map(x => [x, x]) }, { k: "align", label: "Label alignment", type: "select", options: [["Align", "Align"], ["Follow Candles", "Follow candles"]] },
  { k: "timer", label: "Remaining time", type: "check" }, { k: "interval", label: "Interval value above candles", type: "check" },
  { section: "Daily divider" }, { k: "divider", label: "Daily divider & days of week", type: "check" }, { k: "dividerStart", label: "Day start", type: "select", options: ["00:00 (Midnight)", "08:30", "09:30", "18:00"].map(x => [x, x]) },
  { k: "dividerColor", label: "Line & text colour", type: "color" }, { k: "dow", label: "Weekday labels", type: "check" }, { k: "dowAt", label: "Weekday location", type: "select", options: [["Bottom", "Bottom"], ["Top", "Top"]] },
  { section: "Open price lines" }, { k: "opens", label: "Show", type: "check" },
  ...[1, 2, 3, 4, 5].map(j => ({ type: "multi", label: `Open ${j} (label · HH:MM)`, items: [{ k: `h${j}`, type: "check", label: "" }, { k: `h${j}l`, type: "text" }, { k: `h${j}t`, type: "text" }, { k: `h${j}c`, type: "color" }] })),
  { k: "openStyle", label: "Style", type: "select", options: ["Solid", "Dashed", "Dotted"].map(x => [x, x]) }, { k: "openWidth", label: "Width", type: "number", min: 1, max: 4 }, { type: "multi", label: "Text (colour · size)", items: [{ k: "openTextColor", type: "color" }, { k: "openText", type: "number", min: 8, max: 18 }] },
  { section: "Watermark" }, { k: "wm", label: "Show", type: "check" }, { k: "wmTitle", label: "Title", type: "text" }, { k: "wmSub", label: "Subtitle", type: "text" },
  { type: "multi", label: "Sizes (title · subtitle)", items: [{ k: "wmTitleSize", type: "number", min: 10, max: 80 }, { k: "wmSubSize", type: "number", min: 8, max: 40 }] }, { k: "wmColor", label: "Colour", type: "color" }, { k: "wmAlpha", label: "Opacity", type: "number", min: 0.05, max: 1, step: 0.05 },
  { type: "multi", label: "Text position (vertical · horizontal)", items: [{ k: "wmV", type: "select", options: ["top", "middle", "bottom"].map(x => [x, x]) }, { k: "wmH", type: "select", options: ["left", "center", "right"].map(x => [x, x]) }] },
  { k: "wmSymbol", label: "Symbol + date", type: "check" }, { type: "multi", label: "Symbol position", items: [{ k: "wmSymV", type: "select", options: ["top", "middle", "bottom"].map(x => [x, x]) }, { k: "wmSymH", type: "select", options: ["left", "center", "right"].map(x => [x, x]) }] }];
fields.TV_PO3 = [{ section: "Range 1" }, { type: "multi", label: "Show · size", items: [{ k: "r1", type: "check", label: "" }, { k: "r1size", type: "select", options: SIZES3 }] }, { k: "r1shift", label: "Shift range (±3)", type: "number", min: -3, max: 3, step: 0.5 },
  { k: "r1stack", label: "Stack range above & below", type: "check" }, { k: "r1limit", label: "Run from the left edge", type: "check" }, { k: "r1left", label: "Left offset (bars, when not from the edge)", type: "number", min: 0, max: 500 }, { k: "r1right", label: "Right offset (bars)", type: "number", min: 0, max: 200 },
  { section: "Range 2" }, { type: "multi", label: "Show · size", items: [{ k: "r2", type: "check", label: "" }, { k: "r2size", type: "select", options: SIZES3 }] }, { k: "r2shift", label: "Shift range (±3)", type: "number", min: -3, max: 3, step: 0.5 },
  { k: "r2stack", label: "Stack range above & below", type: "check" }, { k: "r2left", label: "Starts N bars after the last bar", type: "number", min: 0, max: 500 }, { k: "r2right", label: "Length (bars)", type: "number", min: 1, max: 500 },
  { section: "Lines (show · label · colour · style · width)" }, { k: "labels", label: "Labels", type: "check" }, { k: "labelSize", label: "Label size", type: "number", min: 8, max: 16 },
  ...PO3_LEVELS.map(([rel, key]) => ({ type: "multi", label: String(rel), items: [{ k: `l${key}t`, type: "check", label: "" }, { k: `l${key}l`, type: "text" }, { k: `l${key}c`, type: "color" }, { k: `l${key}s`, type: "select", options: ["Solid", "Dotted", "Dashed"].map(x => [x, x]) }, { k: `l${key}w`, type: "number", min: 1, max: 4 }] })),
  { section: "Fill zones" }, { k: "fill", label: "Show fill zones", type: "check" }, { k: "fillAlpha", label: "Fill opacity", type: "number", min: 0.02, max: 0.6, step: 0.02 },
  ...PO3_FILLS.map((_, i) => ({ type: "multi", label: `Fill ${PO3_LEVELS[i][0]} → ${PO3_LEVELS[i + 1][0]}`, items: [{ k: `f${i}t`, type: "check", label: "" }, { k: `f${i}c`, type: "color" }] }))];
