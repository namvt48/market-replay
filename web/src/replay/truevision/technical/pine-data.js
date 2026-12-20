// MPL-2.0 — IRWP © I'm Duy; Goldbach PO3 Ranges © Chika_deren_Combine.
// ---------- Goldbach PO3 ranges ----------
export const PO3_LEVELS = [[1.111, "111", "Exit", "#000000", "Solid", 1], [1.0, "100", "High", "#000000", "Solid", 2], [0.97, "097", "0.97", "#4caf50", "Solid", 1], [0.93, "093", "Liquidity", "#000000", "Dotted", 1],
  [0.89, "089", "0.89", "#4caf50", "Solid", 1], [0.83, "083", "GIP", "#ff9800", "Solid", 1], [0.77, "077", "0.77", "#2962ff", "Solid", 1], [0.71, "071", "Flow", "#000000", "Dotted", 1],
  [0.65, "065", "0.65", "#2962ff", "Solid", 1], [0.59, "059", "0.59", "#f23645", "Solid", 1], [0.53, "053", "0.53", "#f23645", "Solid", 1], [0.5, "050", "EQ", "#f23645", "Dotted", 1],
  [0.47, "047", "0.47", "#f23645", "Solid", 1], [0.41, "041", "0.41", "#f23645", "Solid", 1], [0.35, "035", "0.35", "#2962ff", "Solid", 1], [0.29, "029", "Flow", "#000000", "Dotted", 1],
  [0.23, "023", "0.23", "#2962ff", "Solid", 1], [0.17, "017", "GIP", "#ff9800", "Solid", 1], [0.11, "011", "0.11", "#4caf50", "Solid", 1], [0.07, "007", "Liquidity", "#000000", "Dotted", 1],
  [0.03, "003", "0.03", "#4caf50", "Solid", 1], [0.0, "000", "Low", "#000000", "Solid", 2], [-0.111, "m111", "Exit", "#000000", "Solid", 1]];
// fill between level i and i+1: [on, colour]
export const PO3_FILLS = [[false, "#808080"], [false, "#4caf50"], [true, "#4caf50"], [true, "#4caf50"], [false, "#ff9800"], [false, "#ff9800"], [true, "#2962ff"], [true, "#2962ff"], [false, "#2962ff"], [false, "#f23645"],
  [true, "#f23645"], [true, "#f23645"], [false, "#f23645"], [false, "#2962ff"], [true, "#2962ff"], [true, "#2962ff"], [false, "#ff9800"], [false, "#4caf50"], [true, "#4caf50"], [true, "#4caf50"], [false, "#000000"], [false, "#808080"]];
export const irwpDefaults = { fitScale: "intraday",
  htf1: true, htf1tf: 5, htf1n: 10, htf2: true, htf2tf: 15, htf2n: 10, htf3: true, htf3tf: 60, htf3n: 10, htf4: true, htf4tf: 240, htf4n: 10, htf5: true, htf5tf: 1440, htf5n: 10, htf6: true, htf6tf: 10080, htf6n: 10,
  maxSets: 6, dailyOpen: "18:00", bullBody: "#4caf50", bearBody: "#f23645", bullBorder: "#000000", bearBorder: "#000000", bullWick: "#000000", bearWick: "#000000",
  place: "last", offset: 10, space: 1, setGap: 10, width: 2, label: true, labelAt: "Both", align: "Align", labelColor: "#000000", labelSize: 14, timer: true, interval: false,
  divider: true, dividerStart: "18:00", dividerColor: "#000000", dow: true, dowAt: "Bottom",
  opens: true, openStyle: "Dotted", openWidth: 1, openText: 11, openTextColor: "#000000",
  h1: true, h1l: "00:00", h1t: "00:00", h1c: "#000000", h2: true, h2l: "08:30", h2t: "08:30", h2c: "#000000", h3: true, h3l: "09:30", h3t: "09:30", h3c: "#000000", h4: false, h4l: "18:00", h4t: "18:00", h4c: "#000000", h5: false, h5l: "", h5t: "00:00", h5c: "#000000",
  wm: false, wmTitle: "TEXT", wmSub: "PATIENCE  |  DISCIPLINE  |  FEARLESS", wmTitleSize: 28, wmSubSize: 13, wmColor: "#000000", wmAlpha: 0.35, wmV: "top", wmH: "center", wmSymbol: true, wmSymV: "bottom", wmSymH: "center" };
export const po3Defaults = { r1: true, r1size: 243, r1shift: 0, r1stack: false, r1left: 50, r1limit: true, r1right: 5, r2: true, r2size: 729, r2shift: 0, r2stack: false, r2left: 30, r2right: 50,
  labels: true, labelSize: 10, fill: true, fillAlpha: 0.1,
  ...Object.fromEntries(PO3_LEVELS.flatMap(([, key, l, c, s, w]) => [[`l${key}t`, true], [`l${key}l`, l], [`l${key}c`, c], [`l${key}s`, s], [`l${key}w`, w]])),
  ...Object.fromEntries(PO3_FILLS.flatMap(([on, c], i) => [[`f${i}t`, on], [`f${i}c`, c]])) };
