package bars

import (
	"context"
	"encoding/binary"
	"fmt"
	"market-replay/internal/model"
)

// Các consumer journal nhận đúng RBR1 của vùng yêu cầu; digest luôn thuộc toàn bộ series.
type RangeReader func(context.Context, string, string, int64, int64) ([][]byte, error)
type remoteData struct {
	versions map[string]string
	read     RangeReader
}

func RemoteRegistry(symbols []model.SymbolMeta, versions map[string]string, read RangeReader) *Registry {
	return &Registry{symbols: symbols, remote: &remoteData{versions: versions, read: read}}
}
func (r *Registry) Version(symbol, tf string) (string, error) {
	if r.remote != nil {
		v, ok := r.remote.versions[symbol+"."+tf]
		if !ok {
			return "", ErrUnknownSymbolTF
		}
		return v, nil
	}
	var tag string
	err := r.WithDataset(symbol, tf, func(f *BarFile, _ *Calendar, _ string) error { tag = f.ContentDigest(); return nil })
	return tag, err
}
func (r *Registry) WithRange(ctx context.Context, symbol, tf string, lo, hi int64, fn func(*BarFile, *Calendar, string) error) error {
	if r.remote == nil {
		return r.WithDataset(symbol, tf, fn)
	}
	version, err := r.Version(symbol, tf)
	if err != nil {
		return err
	}
	frames, err := r.remote.read(ctx, symbol, tf, lo, hi)
	if err != nil {
		return err
	}
	f, err := joinFrames(frames)
	if err != nil {
		return err
	}
	if f == nil {
		return nil
	}
	f.digestOnce.Do(func() { f.digest = version })
	return fn(f, nil, version)
}
func joinFrames(frames [][]byte) (*BarFile, error) {
	if len(frames) == 0 {
		return nil, nil
	}
	if len(frames) == 1 {
		return checkedFrame(frames[0])
	}
	n := 0
	for _, b := range frames {
		if len(b) < 48 || len(b)%24 != 0 {
			return nil, ErrSizeMismatch
		}
		n += len(b)/24 - 1
	}
	result := make([]byte, 24+24*n)
	copy(result[:24], frames[0])
	binary.LittleEndian.PutUint32(result[8:], uint32(n))
	offset := 0
	for _, b := range frames {
		part, err := newBarFile(b)
		if err != nil {
			return nil, err
		}
		if string(b[12:20]) != string(result[12:20]) {
			return nil, fmt.Errorf("different tick sizes")
		}
		width := part.Count() * 4
		for i := 0; i < 6; i++ {
			copy(result[24+4*i*n+offset:], b[24+i*width:24+(i+1)*width])
		}
		offset += width
	}
	return checkedFrame(result)
}
func checkedFrame(b []byte) (*BarFile, error) {
	f, err := newBarFile(b)
	if err != nil {
		return nil, err
	}
	_, err = f.index(indexPlan{})
	return f, err
}
