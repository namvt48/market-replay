// Only same-origin workspace links participate. A blind challenge needs a new
// engine and store, not the ordinary workspace's open charts or trade history.
const pages = new Set(['/', '/home', '/analytics', '/live', '/research', '/start', '/start/eval'])
let openPage: ((url: URL, refresh: boolean) => Promise<void>) | undefined

export function navigate(href: string, refresh = false) {
  const url = new URL(href, location.href)
  if (!openPage || !internal(url)) return location.assign(href)
  return openPage(url, refresh)
}

function internal(url: URL) {
  return url.origin === location.origin && pages.has(url.pathname) && !url.hash &&
    !(url.pathname === '/' && url.searchParams.has('challenge'))
}

export function installNavigation(open: NonNullable<typeof openPage>, back: () => void) {
  openPage = open
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return
    const url = new URL(link.href)
    if (!internal(url)) return
    event.preventDefault()
    void open(url, false)
  })
  window.addEventListener('popstate', back)
}
