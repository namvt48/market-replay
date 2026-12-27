package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/klauspost/compress/zstd"
	"market-replay/internal/model"
)

const vault = "/srv/market-data/replay"

var allowed = map[string]*regexp.Regexp{
	"unified": regexp.MustCompile(`^(meta/symbols[.]json|bars/[a-zA-Z0-9_-]+/[0-9]{4}-[0-9]{2}/(1m|5s)[.]rbr|flow/[a-zA-Z0-9_-]+/[0-9]{4}-[0-9]{2}/[0-9]{2}[.]json|econ/[a-zA-Z0-9_-]+[.]jsonl)$`),
	"trtrade": regexp.MustCompile(`^trtrade/(index|coverage|(NQ|ES|QQQ)/[a-z]+/[0-9-]+([.][0-9]+)?)[.]json$`),
	"sources": regexp.MustCompile(`^reference/(feed-flow/pack-v1/[a-zA-Z]+-[0-9]+[.]b64|feed-options/packs/nq-[0-9]{8}-[a-z0-9]+-v1[.]json)$`),
}

type object struct {
	hash      string
	size, raw int
}

var hexHash = regexp.MustCompile("^[a-f0-9]{64}$")

func (o *object) UnmarshalJSON(data []byte) error {
	fields := []any{&o.hash, &o.size, &o.raw}
	if err := json.Unmarshal(data, &fields); err != nil || len(fields) != 3 || !hexHash.MatchString(o.hash) || o.size <= 0 || o.raw <= 0 || max(o.size, o.raw) > 64<<20 {
		return fmt.Errorf("invalid manifest entry")
	}
	return nil
}
func load(o object, d *zstd.Decoder) ([]byte, error) {
	path := filepath.Join(vault, "objects", o.hash+".zst")
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() || st.Size() != int64(o.size) {
		return nil, fmt.Errorf("invalid object %s", o.hash)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if fmt.Sprintf("%x", sha256.Sum256(b)) != o.hash {
		return nil, fmt.Errorf("bad digest %s", o.hash)
	}
	raw, err := d.DecodeAll(b, make([]byte, 0, o.raw))
	if err != nil || len(raw) != o.raw {
		return nil, fmt.Errorf("invalid zstd %s", o.hash)
	}
	return raw, nil
}
func prepare(dir string) error {
	if err := os.Mkdir(dir, 0750); err != nil {
		return err
	}
	d, err := zstd.NewReader(nil, zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxMemory(64<<20), zstd.WithDecodeAllCapLimit(true))
	if err != nil {
		return err
	}
	defer d.Close()
	h := sha256.New()
	groups := map[string]map[string]object{}
	for _, name := range []string{"unified", "trtrade", "sources"} {
		b, err := os.ReadFile(filepath.Join(vault, name+".json"))
		if err != nil {
			return err
		}
		h.Write(b)
		var m struct {
			Version int
			Files   map[string]object
		}
		if err := json.Unmarshal(b, &m); err != nil || m.Version != 1 || len(m.Files) == 0 {
			return fmt.Errorf("bad catalog %s: %v", name, err)
		}
		for k, o := range m.Files {
			if !allowed[name].MatchString(k) {
				continue
			}
			if strings.HasPrefix(k, "bars/") {
				p := strings.Split(k, "/")
				stem := p[1] + "." + strings.TrimSuffix(p[3], ".rbr")
				if groups[stem] == nil {
					groups[stem] = map[string]object{}
				}
				groups[stem][p[2]] = o
				continue
			}
			if err := extract(dir, k, o, d); err != nil {
				return fmt.Errorf("%s: %w", k, err)
			}
		}
		fmt.Printf("%s: %x\n", name, sha256.Sum256(b))
	}
	if err := assemble(dir, groups, d); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, ".unified"), []byte(fmt.Sprintf("%x", h.Sum(nil))), 0640)
}
func extract(dir, key string, o object, d *zstd.Decoder) error {
	b, err := load(o, d)
	if err != nil {
		return err
	}
	path := filepath.Join(dir, key)
	if key == "trtrade/coverage.json" {
		var report struct {
			Version int               `json:"version"`
			Rows    []json.RawMessage `json:"rows"`
		}
		if err = json.Unmarshal(b, &report); err != nil || report.Version != 1 {
			return fmt.Errorf("invalid coverage")
		}
		rows := report.Rows[:0]
		for _, r := range report.Rows {
			var row struct{ Kind string }
			if err = json.Unmarshal(r, &row); err != nil {
				return err
			}
			if row.Kind == "premstrike" {
				rows = append(rows, r)
			}
		}
		report.Rows = rows
		b, err = json.Marshal(report)
		if err != nil {
			return err
		}
	}
	if err = os.MkdirAll(filepath.Dir(path), 0750); err != nil {
		return err
	}
	return os.WriteFile(path, b, 0640)
}
func assemble(dir string, groups map[string]map[string]object, d *zstd.Decoder) error {
	raw, err := os.ReadFile(filepath.Join(dir, "meta/symbols.json"))
	if err != nil {
		return err
	}
	var meta []model.SymbolMeta
	if err = json.Unmarshal(raw, &meta); err != nil || len(meta) == 0 {
		return fmt.Errorf("invalid symbol metadata")
	}
	folder := filepath.Join(dir, "bin")
	if err = os.Mkdir(folder, 0750); err != nil {
		return err
	}
	for _, m := range meta {
		for tf, r := range m.Ranges {
			stem := m.Symbol + "." + tf
			parts := groups[stem]
			if len(parts) == 0 {
				return fmt.Errorf("missing %s", stem)
			}
			if err := series(filepath.Join(folder, stem), m, tf, r, parts, d); err != nil {
				return fmt.Errorf("%s: %w", stem, err)
			}
			delete(groups, stem)
		}
	}
	if len(groups) != 0 {
		return fmt.Errorf("unregistered datasets")
	}
	return nil
}

var le = binary.LittleEndian

type span struct {
	Offset int `json:"offset"`
	Count  int `json:"count"`
}
type builder struct {
	out           *os.File
	total, offset int
	last, step    int64
	header        []byte
	zone          *time.Location
	future        bool
	date          string
	until         int64
	index         map[string]span
}

func series(path string, m model.SymbolMeta, tf string, r model.Range, parts map[string]object, d *zstd.Decoder) error {
	loc, err := time.LoadLocation(m.SessionTz)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path+".bin", os.O_CREATE|os.O_EXCL|os.O_RDWR, 0640)
	if err != nil {
		return err
	}
	defer f.Close()
	s := builder{out: f, last: -1, step: 60, zone: loc, future: m.Kind == "future", index: map[string]span{}}
	if tf == "5s" {
		s.step = 5
	}
	months := make([]string, 0, len(parts))
	for month, o := range parts {
		months = append(months, month)
		s.total += o.raw/24 - 1
	}
	sort.Strings(months)
	for _, month := range months {
		b, err := load(parts[month], d)
		if err != nil {
			return err
		}
		if err = s.append(b, month, r.From); err != nil {
			return fmt.Errorf("%s: %w", month, err)
		}
	}
	if s.last != r.To || s.offset != s.total {
		return fmt.Errorf("incorrect series bounds")
	}
	idx, err := json.Marshal(s.index)
	if err != nil {
		return err
	}
	if err = os.WriteFile(path+".idx", idx, 0640); err != nil {
		return err
	}
	h := sha256.New()
	if _, err = f.Seek(0, 0); err != nil {
		return err
	}
	if _, err = io.Copy(h, f); err != nil {
		return err
	}
	fmt.Println(m.Symbol, tf, s.total, len(s.index))
	return os.WriteFile(path+".sha256", []byte(fmt.Sprintf("sha256:%x", h.Sum(nil))), 0640)
}
func (s *builder) append(b []byte, month string, first int64) error {
	start, err := time.Parse("2006-01", month)
	if err != nil || len(b) < 48 || string(b[:4]) != "RBR1" || le.Uint32(b[4:]) != 65537 {
		return fmt.Errorf("bad RBR1 header")
	}
	n := int(le.Uint32(b[8:]))
	if len(b) != 24+24*n {
		return fmt.Errorf("bad column size")
	}
	if s.offset == 0 {
		s.header = append([]byte(nil), b[:24]...)
		le.PutUint32(s.header[8:], uint32(s.total))
		if _, err := s.out.WriteAt(s.header, 0); err != nil {
			return err
		}
		if int64(le.Uint32(b[24:])) != first {
			return fmt.Errorf("incorrect first bar")
		}
	}
	if string(b[12:24]) != string(s.header[12:24]) {
		return fmt.Errorf("tick change")
	}
	end := start.AddDate(0, 1, 0).Unix()
	lo := start.Unix()
	for i := 0; i < n; i++ {
		ts := int64(le.Uint32(b[24+4*i:]))
		if ts <= s.last || ts < lo || ts >= end || ts%s.step != 0 {
			return fmt.Errorf("invalid clock %d", ts)
		}
		s.last = ts
		if ts >= s.until {
			s.nextDay(ts, i)
		}
		row := s.index[s.date]
		row.Count++
		s.index[s.date] = row
	}
	for i := 0; i < 6; i++ {
		if _, err := s.out.WriteAt(b[24+i*4*n:24+(i+1)*4*n], int64(24+4*(i*s.total+s.offset))); err != nil {
			return err
		}
	}
	s.offset += n
	return nil
}
func (s *builder) nextDay(ts int64, i int) {
	t := time.Unix(ts, 0).In(s.zone)
	hour := 24
	if s.future {
		hour = 18
		if t.Hour() >= 18 {
			t = t.AddDate(0, 0, 1)
		}
	}
	s.date = t.Format(time.DateOnly)
	s.until = time.Date(t.Year(), t.Month(), t.Day(), hour, 0, 0, 0, s.zone).Unix()
	s.index[s.date] = span{Offset: s.offset + i}
}
