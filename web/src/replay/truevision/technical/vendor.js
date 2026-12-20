/**
     * @license
     * KLineChart v9.8.12
     * Copyright (c) 2019 lihu.
     * Licensed under Apache License 2.0 https://www.apache.org/licenses/LICENSE-2.0
     */
// Only the named arithmetic callbacks and their range helper, not the chart runtime.
function mt(t, e, i) { var n = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]; return t.forEach((function (t) { var o, r; n[0] = Math.max(null !== (o = t[e]) && void 0 !== o ? o : t, n[0]), n[1] = Math.min(null !== (r = t[i]) && void 0 !== r ? r : t, n[1]); })), n; }
export const vendor = [
    // EMA, klinecharts.min.js:7 columns 34644-35229
    { id: 'EMA', main: true, params: [6, 12, 20], keys: ["ema1", "ema2", "ema3"], calc: function (t, e) { var i = e.calcParams, n = e.figures, o = 0, r = []; return t.map((function (t, e) { var a = {}, s = t.close; return o += s, i.forEach((function (t, i) { e >= t - 1 && (r[i] = e > t - 1 ? (2 * s + (t - 1) * r[i]) / (t + 1) : o / t, a[n[i].key] = r[i]); })), a; })); } },
    // MA, klinecharts.min.js:7 columns 35234-35879
    { id: 'MA', main: true, params: [5, 10, 30, 60], keys: ["ma5", "ma10", "ma30", "ma60"], calc: function (t, e) { var i = e.calcParams, n = e.figures, o = []; return t.map((function (e, r) { var a = {}, s = e.close; return i.forEach((function (e, i) { var l; o[i] = (null !== (l = o[i]) && void 0 !== l ? l : 0) + s, r >= e - 1 && (a[n[i].key] = o[i] / e, o[i] -= t[r - (e - 1)].close); })), a; })); } },
    // BOLL, klinecharts.min.js:7 columns 30620-31183
    { id: 'BOLL', main: true, params: [20, 2], keys: ["up", "mid", "dn"], calc: function (t, e) { var i = e.calcParams, n = i[0] - 1, o = 0; return t.map((function (e, r) { var a = e.close, s = {}; if (o += a, r >= n) {
            s.mid = o / i[0];
            var l = function (t, e) { var i = t.length, n = 0; return t.forEach((function (t) { var i = t.close - e; n += i * i; })), n = Math.abs(n), Math.sqrt(n / i); }(t.slice(r - n, r + 1), s.mid);
            s.up = s.mid + i[1] * l, s.dn = s.mid - i[1] * l, o -= t[r - n].close;
        } return s; })); } },
    // SAR, klinecharts.min.js:7 columns 38689-39628
    { id: 'SAR', main: true, params: [2, 2, 20], keys: ["sar"], calc: function (t, e) { var i = e.calcParams, n = i[0] / 100, o = i[1] / 100, r = i[2] / 100, a = n, s = -100, l = !1, c = 0; return t.map((function (e, i) { var u = c, h = e.high, d = e.low; if (l) {
            (-100 === s || s < h) && (s = h, a = Math.min(a + o, r)), c = u + a * (s - u);
            var p = Math.min(t[Math.max(1, i) - 1].low, d);
            c > e.low ? (c = s, a = n, s = -100, l = !l) : c > p && (c = p);
        }
        else {
            (-100 === s || s > d) && (s = d, a = Math.min(a + o, r)), c = u + a * (s - u);
            var g = Math.max(t[Math.max(1, i) - 1].high, h);
            c < e.high ? (c = s, a = 0, s = -100, l = !l) : c < g && (c = g);
        } return { sar: c }; })); } },
    // MACD, klinecharts.min.js:7 columns 35884-36961
    { id: 'MACD', main: false, params: [12, 26, 9], keys: ["dif", "dea", "macd"], calc: function (t, e) { var i, n, o = e.calcParams, r = 0, a = 0, s = 0, l = 0, c = Math.max(o[0], o[1]); return t.map((function (t, e) { var u = {}, h = t.close; return r += h, e >= o[0] - 1 && (i = e > o[0] - 1 ? (2 * h + (o[0] - 1) * i) / (o[0] + 1) : r / o[0]), e >= o[1] - 1 && (n = e > o[1] - 1 ? (2 * h + (o[1] - 1) * n) / (o[1] + 1) : r / o[1]), e >= c - 1 && (a = i - n, u.dif = a, s += a, e >= c + o[2] - 2 && (l = e > c + o[2] - 2 ? (2 * a + l * (o[2] - 1)) / (o[2] + 1) : s / o[2], u.macd = 2 * (a - l), u.dea = l)), u; })); } },
    // RSI, klinecharts.min.js:7 columns 36966-37755
    { id: 'RSI', main: false, params: [6, 12, 24], keys: ["rsi1", "rsi2", "rsi3"], calc: function (t, e) { var i = e.calcParams, n = e.figures, o = [], r = []; return t.map((function (e, a) { var s, l = {}, c = (null !== (s = t[a - 1]) && void 0 !== s ? s : e).close, u = e.close - c; return i.forEach((function (e, i) { var s, c, h; if (u > 0 ? o[i] = (null !== (s = o[i]) && void 0 !== s ? s : 0) + u : r[i] = (null !== (c = r[i]) && void 0 !== c ? c : 0) + Math.abs(u), a >= e - 1) {
            0 !== r[i] ? l[n[i].key] = 100 - 100 / (1 + o[i] / r[i]) : l[n[i].key] = 0;
            var d = t[a - (e - 1)], p = null !== (h = t[a - e]) && void 0 !== h ? h : d, g = d.close - p.close;
            g > 0 ? o[i] -= g : r[i] -= Math.abs(g);
        } })), l; })); } },
    // KDJ, klinecharts.min.js:7 columns 38099-38684
    { id: 'KDJ', main: false, params: [9, 3, 3], keys: ["k", "d", "j"], calc: function (t, e) { var i = e.calcParams, n = []; return t.forEach((function (e, o) { var r, a, s, l, c = {}, u = e.close; if (o >= i[0] - 1) {
            var h = mt(t.slice(o - (i[0] - 1), o + 1), "high", "low"), d = h[0], p = h[1], g = d - p, v = (u - p) / (0 === g ? 1 : g) * 100;
            c.k = ((i[1] - 1) * (null !== (a = null === (r = n[o - 1]) || void 0 === r ? void 0 : r.k) && void 0 !== a ? a : 50) + v) / i[1], c.d = ((i[2] - 1) * (null !== (l = null === (s = n[o - 1]) || void 0 === s ? void 0 : s.d) && void 0 !== l ? l : 50) + c.k) / i[2], c.j = 3 * c.k - 2 * c.d;
        } n.push(c); })), n; } },
    // OBV, klinecharts.min.js:7 columns 43260-43748
    { id: 'OBV', main: false, params: [30], keys: ["obv", "maObv"], calc: function (t, e) { var i = e.calcParams, n = 0, o = 0, r = []; return t.forEach((function (e, a) { var s, l, c, u, h = null !== (s = t[a - 1]) && void 0 !== s ? s : e; e.close < h.close ? o -= null !== (l = e.volume) && void 0 !== l ? l : 0 : e.close > h.close && (o += null !== (c = e.volume) && void 0 !== c ? c : 0); var d = { obv: o }; n += o, a >= i[0] - 1 && (d.maObv = n / i[0], n -= null !== (u = r[a - (i[0] - 1)].obv) && void 0 !== u ? u : 0), r.push(d); })), r; } },
    // CCI, klinecharts.min.js:7 columns 31673-32091
    { id: 'CCI', main: false, params: [20], keys: ["cci"], calc: function (t, e) { var i = e.calcParams, n = i[0] - 1, o = 0, r = []; return t.map((function (e, a) { var s = {}, l = (e.high + e.low + e.close) / 3; if (o += l, r.push(l), a >= n) {
            var c = o / i[0], u = r.slice(a - n, a + 1), h = 0;
            u.forEach((function (t) { h += Math.abs(t - c); }));
            var d = h / i[0];
            s.cci = 0 !== d ? (l - c) / d / .015 : 0;
            var p = (t[a - n].high + t[a - n].low + t[a - n].close) / 3;
            o -= p;
        } return s; })); } },
    // DMI, klinecharts.min.js:7 columns 33771-34639
    { id: 'DMI', main: false, params: [14, 6], keys: ["pdi", "mdi", "adx", "adxr"], calc: function (t, e) { var i = e.calcParams, n = 0, o = 0, r = 0, a = 0, s = 0, l = 0, c = 0, u = 0, h = []; return t.forEach((function (e, d) { var p, g, v = {}, f = null !== (p = t[d - 1]) && void 0 !== p ? p : e, y = f.close, m = e.high, _ = e.low, x = m - _, S = Math.abs(m - y), C = Math.abs(y - _), b = m - f.high, T = f.low - _, w = Math.max(Math.max(x, S), C), E = b > 0 && b > T ? b : 0, I = T > 0 && T > b ? T : 0; if (n += w, o += E, r += I, d >= i[0] - 1) {
            d > i[0] - 1 ? (a = a - a / i[0] + w, s = s - s / i[0] + E, l = l - l / i[0] + I) : (a = n, s = o, l = r);
            var P = 0, D = 0;
            0 !== a && (P = 100 * s / a, D = 100 * l / a), v.pdi = P, v.mdi = D;
            var M = 0;
            D + P !== 0 && (M = Math.abs(D - P) / (D + P) * 100), c += M, d >= 2 * i[0] - 2 && (u = d > 2 * i[0] - 2 ? (u * (i[0] - 1) + M) / i[0] : c / i[0], v.adx = u, d >= 2 * i[0] + i[1] - 3 && (v.adxr = ((null !== (g = h[d - (i[1] - 1)].adx) && void 0 !== g ? g : 0) + u) / 2));
        } h.push(v); })), h; } },
    // WR, klinecharts.min.js:7 columns 40710-41257
    { id: 'WR', main: false, params: [6, 10, 14], keys: ["wr1", "wr2", "wr3"], calc: function (t, e) { var i = e.calcParams, n = e.figures; return t.map((function (e, o) { var r = {}, a = e.close; return i.forEach((function (e, i) { var s = e - 1; if (o >= s) {
            var l = mt(t.slice(o - s, o + 1), "high", "low"), c = l[0], u = c - l[1];
            r[n[i].key] = 0 === u ? 0 : (a - c) / u * 100;
        } })), r; })); } },
    // AO, klinecharts.min.js:7 columns 29768-30611
    { id: 'AO', main: false, params: [5, 34], keys: ["ao"], calc: function (t, e) { var i = e.calcParams, n = Math.max(i[0], i[1]), o = 0, r = 0, a = 0, s = 0; return t.map((function (e, l) { var c = {}, u = (e.low + e.high) / 2; if (o += u, r += u, l >= i[0] - 1) {
            a = o / i[0];
            var h = t[l - (i[0] - 1)];
            o -= (h.low + h.high) / 2;
        } if (l >= i[1] - 1) {
            s = r / i[1];
            h = t[l - (i[1] - 1)];
            r -= (h.low + h.high) / 2;
        } return l >= n - 1 && (c.ao = a - s), c; })); } },
    // ROC, klinecharts.min.js:7 columns 44508-44956
    { id: 'ROC', main: false, params: [12, 6], keys: ["roc", "maRoc"], calc: function (t, e) { var i = e.calcParams, n = [], o = 0; return t.forEach((function (e, r) { var a, s, l = {}; if (r >= i[0] - 1) {
            var c = e.close, u = (null !== (a = t[r - i[0]]) && void 0 !== a ? a : t[r - (i[0] - 1)]).close;
            l.roc = 0 !== u ? (c - u) / u * 100 : 0, o += l.roc, r >= i[0] - 1 + i[1] - 1 && (l.maRoc = o / i[1], o -= null !== (s = n[r - (i[1] - 1)].roc) && void 0 !== s ? s : 0);
        } n.push(l); })), n; } },
];
