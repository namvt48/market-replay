package stream

import "container/list"

type item struct {
	key  string
	data Result
}
type cache struct {
	order   list.List
	entries map[string]*list.Element
	free    int
}

func newCache(limit int) *cache { return &cache{entries: map[string]*list.Element{}, free: limit} }
func (c *cache) get(key string) (Result, bool) {
	if e := c.entries[key]; e != nil {
		c.order.MoveToFront(e)
		return e.Value.(item).data, true
	}
	return Result{}, false
}
func (c *cache) add(key string, data Result) {
	c.entries[key] = c.order.PushFront(item{key, data})
	c.free -= len(data.Body) + 1024
	for c.free < 0 {
		e := c.order.Back()
		old := c.order.Remove(e).(item)
		delete(c.entries, old.key)
		c.free += len(old.data.Body) + 1024
	}
}
