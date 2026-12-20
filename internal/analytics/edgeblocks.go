package analytics

import "market-replay/internal/model"

// A boundary is the exclusive end of a chronological block. Days counts
// distinct UTC close dates through that boundary, not elapsed calendar days.
type edgeBoundary struct {
	end  int
	days int
}

const secondsPerUTCDay = 24 * 60 * 60

// edgeBlocks uses the same UTC realization dates as default Performance.
// The journal has no position ID. A cut after day D is safe only when every
// later exit opened after D. This also keeps partial exits together even
// after a scale-in changes their average entry price. Input slices are sorted
// by exit. Tiny epoch-relative sequences have no usable calendar; preserve
// their historical trade split but never promote it to day-based evidence.
func edgeBlocks(exits []int64, trades []model.Trade) []edgeBoundary {
	n := len(exits)
	if n == 0 || exits[n-1] < secondsPerUTCDay {
		return nil
	}
	blocks := []edgeBoundary{{end: n}}
	lastOpen := exits[n-1]
	j := len(trades) - 1
	days := 1
	for i := n - 1; i > 0; i-- {
		day := exits[i-1] / secondsPerUTCDay
		if day == exits[i]/secondsPerUTCDay {
			continue
		}
		for j >= 0 && trades[j].ExitTs/secondsPerUTCDay > day {
			if trades[j].EntryTs > 0 {
				lastOpen = min(lastOpen, trades[j].EntryTs)
			}
			j--
		}
		if lastOpen/secondsPerUTCDay > day {
			blocks = append(blocks, edgeBoundary{end: i, days: days})
		}
		days++
	}
	for i, j := 0, len(blocks)-1; i < j; i, j = i+1, j-1 {
		blocks[i], blocks[j] = blocks[j], blocks[i]
	}
	for i := range blocks {
		blocks[i].days = days - blocks[i].days
	}
	return blocks
}

// Pick the nearest safe cut to floor(split * distinct days), preferring
// more holdout days on ties. Never manufacture OOS inside the only block.
func splitEdgeBlocks(blocks []edgeBoundary, split float64) int {
	if len(blocks) < 2 {
		return len(blocks)
	}
	target := int(split * float64(blocks[len(blocks)-1].days))
	best := 0
	for i := 1; i < len(blocks)-1; i++ {
		if blocks[i].days-target < target-blocks[best].days {
			best = i
		}
	}
	return best + 1
}
