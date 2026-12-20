package bars

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"time"

	"market-replay/internal/model"
)

type QualitySource struct {
	Symbol string `json:"symbol"`
	TF     string `json:"tf"`
	First  int64  `json:"first"`
	Last   int64  `json:"last"`
	Bars   int    `json:"bars"`
}

// QualitySources is cheap: read only the bounds of registered datasets,
// never the possibly stale metadata ranges or the entire archive at startup.
func (r *Registry) QualitySources() []QualitySource {
	items := make([]QualitySource, 0, len(r.slots))
	for k, s := range r.slots {
		s.mu.RLock()
		items = append(items, describeFile(k, s.file))
		s.mu.RUnlock()
	}
	slices.SortFunc(items, func(a, b QualitySource) int {
		return cmp.Or(cmp.Compare(a.Symbol, b.Symbol), cmp.Compare(a.TF, b.TF))
	})
	return items
}

func describeFile(k key, f *BarFile) QualitySource {
	return QualitySource{
		Symbol: k.Symbol, TF: k.Tf, First: f.TsAt(0), Last: f.TsAt(f.Count() - 1), Bars: f.Count(),
	}
}

type anomaly struct {
	Kind     string `json:"kind"`
	From     int64  `json:"from"`
	To       int64  `json:"to"`
	Missing  int64  `json:"missing"`
	Excluded int64  `json:"excluded"`
}

type QualityReport struct {
	QualitySource
	Checked      int64      `json:"checked"`
	Zone         string     `json:"zone"`
	Schedule     string     `json:"schedule"`
	Step         int64      `json:"step"`
	MinInterval  int64      `json:"minInterval"`
	GapStep      int64      `json:"gapStep"`
	Stale        bool       `json:"stale"`
	Different    bool       `json:"different"`
	Duplicates   int        `json:"duplicates"`
	Reversed     int        `json:"reversed"`
	OffGrid      int        `json:"offGrid"`
	InvalidOHLC  int        `json:"invalidOHLC"`
	Gaps         int        `json:"gaps"`
	Breaks       int        `json:"breaks"`
	Missing      int64      `json:"missing"`
	Excluded     int64      `json:"excluded"`
	Examples     []anomaly  `json:"examples"`
	Comparison   *alignment `json:"comparison,omitempty"`
}

type alignment struct {
	Compared   int   `json:"compared"`
	Incomplete int   `json:"incomplete"`
	Mismatched int   `json:"mismatched"`
	Unpaired   int   `json:"unpaired"`
	TailLag    int64 `json:"tailLag"`
}

// Inspect the read-only disk candidate, not just the published mapping:
// a reload rejects duplicates and retains the previous, valid mapping.
// Do not run indexing or create/refresh .roll files during an audit.
func (r *Registry) Quality(ctx context.Context, symbol, tf string, now time.Time) (QualityReport, error) {
	k := key{Symbol: symbol, Tf: tf}
	s := r.slots[k]
	meta, ok := findSymbolMeta(r.Symbols(), symbol)
	if !ok || s == nil {
		return QualityReport{}, ErrUnknownSymbolTF
	}
	before, err := datasetTag(s.binPath, 0)
	if err != nil {
		return QualityReport{}, err
	}
	file, err := openBarFile(s.binPath)
	if err != nil {
		return QualityReport{}, err
	}
	defer file.Close()
	report := QualityReport{QualitySource: describeFile(k, file), Checked: now.Unix(), Examples: []anomaly{}}
	report.Stale = report.Checked-report.Last > int64(72*time.Hour/time.Second)
	if err := report.scan(ctx, file, meta); err != nil {
		return QualityReport{}, err
	}
	if err := report.compare(ctx, r, file); err != nil {
		return QualityReport{}, err
	}
	tag, err := datasetTag(s.binPath, file.Count())
	if err != nil {
		return QualityReport{}, err
	}
	s.mu.RLock()
	report.Different = tag != s.tag || report.Duplicates+report.Reversed > 0
	s.mu.RUnlock()
	after, err := datasetTag(s.binPath, 0)
	if err != nil || before != after {
		return QualityReport{}, errors.New("source changed during scan")
	}
	return report, nil
}

func qualityStep(value string) int64 {
	tf, err := parseChartTimeframe(value)
	if err != nil {
		return 0
	}
	switch tf.unit {
	case 's':
		return int64(tf.multiplier)
	case 'm':
		return int64(tf.multiplier) * 60
	case 'h':
		return int64(tf.multiplier) * 3600
	default:
		return 0
	}
}

// Count unobserved grid positions inside the chosen regular schedule.
// Jump between local session boundaries rather than visiting each missing
// second. Offset transitions split runs, including the DST weekends.
func (q *QualityReport) missingSlots(zone *zoneWindow, from, to int64) (int64, int64) {
	var missing, excluded int64
	for from < to {
		local := from + zone.offsetAt(from)
		day := floorDivSeconds(local, daySeconds)
		weekday := time.Weekday((day + 4) % 7)
		second := local - day*daySeconds
		boundary, open := int64(daySeconds), true
		switch q.Schedule {
		case "futures":
			switch {
			case second < 17*3600:
				boundary = 17 * 3600
				open = weekday != time.Saturday && weekday != time.Sunday
			case second < 18*3600:
				boundary, open = 18*3600, false
			default:
				open = weekday != time.Friday && weekday != time.Saturday
			}
		case "cash":
			switch {
			case second < 60*rthOpenMinute:
				boundary, open = 60*rthOpenMinute, false
			case second < 60*rthCloseMinute:
				boundary = 60 * rthCloseMinute
				open = weekday != time.Saturday && weekday != time.Sunday
			default:
				open = false
			}
		}
		end := min(to, from+boundary-second, zone.until)
		n := (end - from + q.GapStep - 1) / q.GapStep
		if open {
			missing += n
		} else {
			excluded += n
		}
		from += n * q.GapStep
	}
	return missing, excluded
}

// Some archives use a nominal 1m slot for coarser source bars. Only use a
// coarser gap grid when its shortest interval actually occurs repeatedly,
// and every timestamp fits it. Never fill, resample or alter the source.
func gapStep(ctx context.Context, f *BarFile, declared int64) int64 {
	if declared == 0 || f.Count() < 3 {
		return declared
	}
	step := int64(0)
	occurrences := 0
	prev := f.TsAt(0)
	for i := 1; i < f.Count(); i++ {
		if i%16384 == 0 && ctx.Err() != nil {
			return declared
		}
		ts := f.TsAt(i)
		delta := ts - prev
		if delta <= declared || delta%declared != 0 {
			return declared
		}
		if step == 0 || delta < step {
			step, occurrences = delta, 0
		}
		if delta == step {
			occurrences++
		}
		prev = ts
	}
	if occurrences < 2 {
		return declared
	}
	for i := range f.Count() {
		if f.TsAt(i)%step != 0 || (i%16384 == 0 && ctx.Err() != nil) {
			return declared
		}
	}
	return step
}

func (q *QualityReport) scan(ctx context.Context, file *BarFile, meta model.SymbolMeta) error {
	q.Step, q.Zone, q.Schedule = qualityStep(q.TF), meta.SessionTz, "continuous"
	q.GapStep = gapStep(ctx, file, q.Step)
	if meta.Kind == "future" {
		q.Schedule = "futures"
	} else if meta.Kind == "stock" && q.Zone == "America/New_York" {
		q.Schedule = "cash"
	}
	loc, err := cachedLoadLocation(q.Zone)
	if err != nil {
		return err
	}
	zone := newZoneWindow(loc)
	previous := file.TsAt(0)
	for i := range file.Count() {
		if i%16384 == 0 && ctx.Err() != nil {
			return ctx.Err()
		}
		ts := file.TsAt(i)
		if q.Step > 0 && ts%q.Step != 0 {
			q.OffGrid++
			q.note(q.OffGrid, anomaly{Kind: "Off grid", From: ts, To: ts})
		}
		o, c := file.OpenAt(i), file.CloseAt(i)
		if file.LowAt(i) > min(o, c) || file.HighAt(i) < max(o, c) {
			q.InvalidOHLC++
			q.note(q.InvalidOHLC, anomaly{Kind: "Invalid OHLC", From: ts, To: ts})
		}
		if i > 0 {
			q.interval(zone, previous, ts)
		}
		previous = ts
	}
	return nil
}

func (q *QualityReport) note(number int, issue anomaly) {
	if number <= 8 {
		q.Examples = append(q.Examples, issue)
	}
}

func (q *QualityReport) interval(zone *zoneWindow, previous, ts int64) {
	delta := ts - previous
	switch {
	case delta == 0:
		q.Duplicates++
		q.note(q.Duplicates, anomaly{Kind: "Duplicate", From: previous, To: ts})
		return
	case delta < 0:
		q.Reversed++
		zone.until = -1
		q.note(q.Reversed, anomaly{Kind: "Reversed", From: previous, To: ts})
		return
	case q.MinInterval == 0 || delta < q.MinInterval:
		q.MinInterval = delta
	}
	if q.GapStep == 0 || delta <= q.GapStep || delta%q.GapStep != 0 {
		return
	}
	missing, excluded := q.missingSlots(zone, previous+q.GapStep, ts)
	q.Missing += missing
	q.Excluded += excluded
	if missing > 0 {
		q.Gaps++
		q.note(q.Gaps, anomaly{Kind: "Potential gap", From: previous, To: ts, Missing: missing, Excluded: excluded})
	} else {
		q.Breaks++
		q.note(q.Breaks, anomaly{Kind: "Expected break", From: previous, To: ts, Excluded: excluded})
	}
}

// Compare only fully covered minute buckets in the overlapping archive.
// Sparse buckets are separate, not fabricated by padding with zero volume.
func (q *QualityReport) compare(ctx context.Context, r *Registry, file *BarFile) error {
	if q.Duplicates+q.Reversed+q.OffGrid > 0 || (q.TF != "5s" && q.TF != "1m") {
		return nil
	}
	peer := "5s"
	if q.TF == "5s" {
		peer = "1m"
	}
	if r.slots[key{Symbol: q.Symbol, Tf: peer}] == nil {
		return nil
	}
	return r.WithDataset(q.Symbol, peer, func(other *BarFile, _ *Calendar, _ string) error {
		fine, coarse := other, file
		if peer == "1m" {
			fine, coarse = file, other
		}
		if int64(fine.TickNum())*int64(coarse.TickDen()) != int64(coarse.TickNum())*int64(fine.TickDen()) {
			return errors.New("incompatible tick grids")
		}
		return q.compareMinutes(ctx, fine, coarse)
	})
}

func (q *QualityReport) compareMinutes(ctx context.Context, fine, coarse *BarFile) error {
	lastFine := fine.TsAt(fine.Count()-1) / 60 * 60
	lastCoarse := coarse.TsAt(coarse.Count() - 1)
	q.Comparison = &alignment{TailLag: lastFine - lastCoarse}
	a := q.Comparison
	start := max(fine.TsAt(0)/60*60, coarse.TsAt(0))
	end := min(lastFine, lastCoarse)
	i, j := fine.IndexAtOrAfter(start), coarse.IndexAtOrAfter(start)
	for i < fine.Count() || j < coarse.Count() {
		if (j+a.Unpaired)%4096 == 0 && ctx.Err() != nil {
			return ctx.Err()
		}
		ft, ct := end+60, end+60
		if i < fine.Count() {
			ft = fine.TsAt(i) / 60 * 60
		}
		if j < coarse.Count() {
			ct = coarse.TsAt(j)
		}
		if min(ft, ct) > end {
			break
		}
		first := i
		if ft <= ct {
			for i < fine.Count() && fine.TsAt(i) < ft+60 {
				i++
			}
		}
		if ft != ct {
			a.Unpaired++
			q.note(a.Unpaired, anomaly{Kind: "Unpaired minute", From: min(ft, ct), To: min(ft, ct)})
		} else {
			q.compareBucket(fine, coarse, first, i, j)
		}
		if ct <= ft {
			j++
		}
	}
	return nil
}

func (q *QualityReport) compareBucket(fine, coarse *BarFile, first, end, j int) {
	a := q.Comparison
	ts := coarse.TsAt(j)
	if end-first != 12 || ts%60 != 0 {
		a.Incomplete++
		return
	}
	low, high := fine.LowAt(first), fine.HighAt(first)
	var volume uint64
	for i := first; i < end; i++ {
		if fine.TsAt(i) != ts+int64(i-first)*5 {
			a.Incomplete++
			return
		}
		low, high = min(low, fine.LowAt(i)), max(high, fine.HighAt(i))
		volume += uint64(fine.VolumeAt(i))
	}
	a.Compared++
	if fine.OpenAt(first) != coarse.OpenAt(j) || fine.CloseAt(end-1) != coarse.CloseAt(j) ||
		high != coarse.HighAt(j) || low != coarse.LowAt(j) || volume != uint64(coarse.VolumeAt(j)) {
		a.Mismatched++
		q.note(a.Mismatched, anomaly{Kind: "OHLCV mismatch", From: ts, To: ts})
	}
}
