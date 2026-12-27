package bars

import (
	"context"
	"errors"
	"testing"
)

func TestRemotePages(t *testing.T) {
	a := simpleFixture(2, 60, 60)
	b := simpleFixture(3, 180, 60)
	r := RemoteRegistry(nil, map[string]string{"NQ.1m": "whole"}, func(context.Context, string, string, int64, int64) ([][]byte, error) { return [][]byte{a, b}, nil })
	err := r.WithRange(t.Context(), "NQ", "1m", 60, 300, func(f *BarFile, _ *Calendar, _ string) error {
		if f.Count() != 5 || f.TsAt(2) != 180 || f.HighAt(2) != 102 || f.LowAt(1) != 100 || f.VolumeAt(4) != 12 || f.ContentDigest() != "whole" {
			t.Fatal("invalid stitched columns or provenance")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = joinFrames([][]byte{a, a}); !errors.Is(err, ErrNonMonotonicTs) {
		t.Fatal(err)
	}
}
