package stream

import (
	"bytes"
	"io"
	"net/http"
	"os"
	"testing"

	"github.com/klauspost/compress/zstd"
)

func TestSSHHost(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("MARKET_REPLAY_SSH_HOST", "")
	if _, err := sshHost(); err == nil {
		t.Fatal("missing destination accepted")
	}
	dir := home + "/.config/market-replay"
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dir+"/ssh-host", []byte("reader@market.example\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := sshHost(); err != nil || got != "reader@market.example" {
		t.Fatalf("file: %q, %v", got, err)
	}
	t.Setenv("MARKET_REPLAY_SSH_HOST", "data-alias")
	if got, err := sshHost(); err != nil || got != "data-alias" {
		t.Fatalf("override: %q, %v", got, err)
	}
	for _, bad := range []string{"-oProxyCommand=bad", "host:path", "user@-option", "one\ntwo", "user@two words"} {
		t.Setenv("MARKET_REPLAY_SSH_HOST", bad)
		if _, err := sshHost(); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}

type pageTransport struct {
	raw    []byte
	reads  int
	digest string
}

func (p *pageTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	p.reads++
	return &http.Response{
		ProtoMajor: 2, StatusCode: http.StatusOK,
		Header: http.Header{
			"X-Snapshot":       {req.Header.Get("X-Snapshot")},
			"X-Bars-Truncated": {"1"},
			"Content-Encoding": {"zstd"},
			"X-Digest":         {p.digest},
		},
		Body: io.NopCloser(bytes.NewReader(p.raw)),
	}, nil
}

func TestStreamingCacheLifetime(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("XDG_CACHE_HOME", dir)
	enc, err := zstd.NewWriter(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer enc.Close()
	const path = "/api/v1/bars?symbol=NQ&tf=1m"
	for _, page := range []string{"first", "second"} {
		c, err := Open()
		if err != nil {
			t.Fatal(err)
		}
		c.Revision = "snap"
		p := &pageTransport{raw: enc.EncodeAll([]byte(page), nil)}
		p.digest = sum(p.raw)
		c.http.Transport = p
		for range 2 {
			r, err := c.Get(t.Context(), path)
			if err != nil || string(r.Body) != page || r.Header.Get("X-Bars-Truncated") != "1" {
				t.Fatalf("session %s: got %q, headers %v, err %v", page, r.Body, r.Header, err)
			}
		}
		if p.reads != 1 {
			t.Fatalf("session %s: %d upstream reads, want 1", page, p.reads)
		}
		entries, err := os.ReadDir(dir)
		if err != nil || len(entries) != 0 {
			t.Errorf("unexpected disk cache while running: %v, %v", entries, err)
		}
		c.Close()
	}
}

func TestDamagedPageIsNotCached(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	c, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	enc, err := zstd.NewWriter(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer enc.Close()
	p := &pageTransport{raw: enc.EncodeAll([]byte("verified"), nil), digest: sum([]byte("different"))}
	c.http.Transport = p
	const path = "/api/v1/flow?symbol=NQ"
	if _, err := c.Get(t.Context(), path); err == nil {
		t.Fatal("accepted damaged response")
	}
	p.digest = sum(p.raw)
	r, err := c.Get(t.Context(), path)
	if err != nil || string(r.Body) != "verified" || p.reads != 2 {
		t.Fatalf("retry: got %q after %d reads, err %v", r.Body, p.reads, err)
	}
}
