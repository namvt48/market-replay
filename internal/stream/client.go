// Package stream chỉ đọc dữ liệu thị trường qua một kết nối HTTP/2 trên SSH.
package stream

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/klauspost/compress/zstd"
	"golang.org/x/sys/unix"
	"market-replay/internal/econ"
)

var validSSHHost = regexp.MustCompile(`^([A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.-]*$`)

func sshHost() (string, error) {
	host := os.Getenv("MARKET_REPLAY_SSH_HOST")
	if host == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		data, err := os.ReadFile(filepath.Join(home, ".config", "market-replay", "ssh-host"))
		if err != nil {
			return "", fmt.Errorf("set MARKET_REPLAY_SSH_HOST or provide ssh-host: %w", err)
		}
		host = strings.TrimSpace(string(data))
	}
	if !validSSHHost.MatchString(host) {
		return "", errors.New("invalid SSH destination: expected [user@]host or SSH alias")
	}
	return host, nil
}

func tunnel(ctx context.Context, _, _ string) (net.Conn, error) {
	host, err := sshHost()
	if err != nil {
		return nil, err
	}
	fds, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_STREAM|unix.SOCK_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	local, remote := os.NewFile(uintptr(fds[0]), "local"), os.NewFile(uintptr(fds[1]), "remote")
	defer local.Close()
	defer remote.Close()
	conn, err := net.FileConn(local)
	if err != nil {
		return nil, err
	}
	cmd := exec.Command("/usr/bin/ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oUpdateHostKeys=no", "-oForwardAgent=no", "-oClearAllForwardings=yes", "-oForwardX11=no", "-oControlPath=none", "-oConnectTimeout=10", "-oServerAliveInterval=10", "-oServerAliveCountMax=2", host, "exec /usr/bin/nc -N -U /run/market-stream/data.sock")
	cmd.Stdin = remote
	cmd.Stdout = remote
	cmd.Stderr = os.Stderr
	if err = ctx.Err(); err == nil {
		err = cmd.Start()
	}
	if err != nil {
		conn.Close()
		return nil, err
	}
	go func() {
		if err := cmd.Wait(); err != nil {
			log.Printf("market SSH: %v", err)
		}
		conn.Close()
	}()
	return conn, nil
}

type Catalog struct {
	Revision string
	Symbols  json.RawMessage
	Versions map[string]string
	Calendar econ.Meta
}
type Result struct {
	Status int
	Header http.Header
	Body   []byte
}
type flight struct {
	done   chan struct{}
	result Result
	err    error
}
type Client struct {
	Catalog
	http    *http.Client
	dec     *zstd.Decoder
	mu      sync.Mutex
	pending map[string]*flight
	cache   *cache
	workers chan struct{}
}

func Open() (*Client, error) {
	dec, err := zstd.NewReader(nil, zstd.WithDecoderConcurrency(4), zstd.WithDecoderMaxMemory(48<<20))
	if err != nil {
		return nil, err
	}
	var p http.Protocols
	p.SetUnencryptedHTTP2(true)
	tr := &http.Transport{DialContext: tunnel, Protocols: &p, MaxConnsPerHost: 1, DisableCompression: true, IdleConnTimeout: 4 * time.Minute, ResponseHeaderTimeout: 95 * time.Second}
	return &Client{
		http: &http.Client{
			Transport:     tr,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		dec:     dec,
		pending: make(map[string]*flight),
		cache:   newCache(128 << 20),
		workers: make(chan struct{}, 12),
	}, nil
}
func (c *Client) Close() { c.http.CloseIdleConnections() }
func (c *Client) Connect(ctx context.Context) error {
	data, err := c.fetch(ctx, "/catalog")
	if err != nil {
		return err
	}
	var catalog Catalog
	if data.Status != 200 || json.Unmarshal(data.Body, &catalog) != nil || len(catalog.Revision) != 64 || len(catalog.Versions) == 0 || len(catalog.Symbols) == 0 {
		return errors.New("invalid market catalog")
	}
	c.Catalog = catalog
	return nil
}
func sum(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }
func (c *Client) fetch(ctx context.Context, path string) (Result, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", "http://localhost"+path, nil)
	if err != nil {
		return Result{}, err
	}
	req.Header.Set("X-Snapshot", c.Revision)
	resp, err := c.http.Do(req)
	if err != nil {
		return Result{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == 409 {
		return Result{}, errors.New("market snapshot changed; restart Market Replay")
	}
	if resp.ProtoMajor != 2 || resp.Header.Get("Content-Encoding") != "zstd" || (c.Revision != "" && resp.Header.Get("X-Snapshot") != c.Revision) {
		return Result{}, fmt.Errorf("bad market response: %s", resp.Status)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 40<<20))
	if err != nil {
		return Result{}, err
	}
	if sum(raw) != resp.Header.Get("X-Digest") {
		return Result{}, errors.New("damaged market response")
	}
	body, err := c.dec.DecodeAll(raw, nil)
	return Result{resp.StatusCode, resp.Header, body}, err
}
func (c *Client) Get(ctx context.Context, path string) (Result, error) {
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	if strings.HasPrefix(path, "/api/v1/data-quality") {
		ctx, cancel := context.WithTimeout(ctx, 100*time.Second)
		defer cancel()
		return c.fetch(ctx, path)
	}
	c.mu.Lock()
	if hit, ok := c.cache.get(path); ok {
		c.mu.Unlock()
		return hit, nil
	}
	f := c.pending[path]
	if f == nil {
		f = &flight{done: make(chan struct{})}
		c.pending[path] = f
		go c.read(path, f)
	}
	c.mu.Unlock()
	select {
	case <-ctx.Done():
		return Result{}, ctx.Err()
	case <-f.done:
		return f.result, f.err
	}
}
func (c *Client) read(path string, f *flight) {
	defer func() {
		c.mu.Lock()
		delete(c.pending, path)
		if f.err == nil && (f.result.Status == 200 || f.result.Status == 404) {
			c.cache.add(path, f.result)
		}
		close(f.done)
		c.mu.Unlock()
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	select {
	case c.workers <- struct{}{}:
		defer func() { <-c.workers }()
	case <-ctx.Done():
		f.err = ctx.Err()
		return
	}
	f.result, f.err = c.fetch(ctx, path)
}
