// qt.js:25–30: fractional logical index stops at the next bar across a market gap.
import {idxOf} from "./clock.js";
export function qtX(list, xAxis, ms) {
  const n = list.length, bar = n > 1 ? list[n - 1].timestamp - list[n - 2].timestamp : 60000;
  if (ms < list[0].timestamp) return xAxis.convertToPixel(-(list[0].timestamp - ms) / bar);
  const i = Math.max(0, idxOf(list, ms));
  return xAxis.convertToPixel(i + (i === n - 1 ? (ms - list[i].timestamp) / bar : Math.min(1, (ms - list[i].timestamp) / bar)));
}
