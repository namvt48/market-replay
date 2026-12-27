import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useUiStore } from '../store/ui-store'
import { DataCenter } from './DataCenter'

const endpoint = '/api/v1/trtrade?coverage=1'
const day = '2026-12-24'
const previous = '2026-12-23'
const statuses = ['COMPLETE', 'PARTIAL', 'MISSING', 'ESTIMATED', 'BLOCKED', 'UNVERIFIED', 'RETRY']
const report = { version: 1, rows: [
  { symbol: 'ES', day: previous, kind: 'ticks', status: 'PARTIAL', matched: 325, total: 390, detail: 'Earlier ES session' },
  { symbol: 'NQ', day, kind: 'ticks', status: 'COMPLETE', matched: 1234, total: 1234, detail: 'NQ prints' },
  { symbol: 'NQ', day, kind: 'premstrike', status: 'UNVERIFIED', matched: 14, total: null, detail: 'No denominator', first: 1798112345 },
  ...statuses.map((status, i) => ({ symbol: 'ES', day, status,
    kind: ['ticks', 'big', 'heat', 'gex', 'ivwalls', 'spot', 'premium'][i],
    matched: i === 2 ? 0 : null, total: i === 2 ? 390 : null, detail: `ES ${status.toLowerCase()}` })),
] }

function installApi(coverage: () => Response, trtrade = true) {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    switch (String(input)) {
      case '/api/v1/data-quality': return Response.json([])
      case '/api/v1/backups': return Response.json({ directory: 'private', snapshots: [] })
      case '/api/v1/symbols': return Response.json([{ symbol: 'NQ', marketSource: trtrade ? 'trtrade' : undefined }])
      case endpoint: return coverage()
      default: throw Error('Unexpected request: ' + String(input))
    }
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useUiStore.getState().setBlindReplay(false)
})

describe('Data Coverage', () => {
  it('filters published NY sessions locally, preserving statuses, zero and unknown counts', async () => {
    const coverage = vi.fn(() => Response.json(report))
    installApi(coverage)
    const user = userEvent.setup()
    render(<DataCenter />)
    const symbol = await screen.findByRole('combobox', { name: 'Symbol' })
    const session = screen.getByRole('combobox', { name: 'Session day' })
    expect(session).toHaveValue(day)
    await user.selectOptions(symbol, 'ES')
    const table = within(screen.getByRole('table', { name: 'Data Coverage' }))
    for (const status of statuses) expect(table.getByRole('cell', { name: status })).toBeVisible()
    expect(table.getByRole('row', { name: /MISSING/ })).toHaveTextContent('0 / 390')
    expect(table.getByRole('row', { name: /UNVERIFIED/ })).toHaveTextContent('— / —')
    expect(table.queryByText('NQ prints')).not.toBeInTheDocument()
    await user.selectOptions(session, previous)
    expect(screen.getByText('Earlier ES session')).toBeVisible()
    expect(screen.queryByText('ES partial')).not.toBeInTheDocument()
    await user.selectOptions(symbol, 'NQ')
    expect(screen.getByText(/no coverage report for this symbol and session/i)).toBeVisible()
    await user.selectOptions(session, day)
    expect(screen.getByRole('row', { name: /Premium by Strike/ })).toHaveTextContent('14 / —')
    expect(screen.queryByText(/1798112345/)).not.toBeInTheDocument()
    expect(screen.getByText('NQ prints')).toBeVisible()
    expect(screen.getByText('1,234 / 1,234')).toBeVisible()
    expect(coverage).toHaveBeenCalledTimes(1)
  })

  it('distinguishes a non-trtrade catalog from absent feeds without querying the archive', async () => {
    const coverage = vi.fn(() => Response.json(report))
    installApi(coverage, false)
    render(<DataCenter />)
    expect(await screen.findByText(/unavailable outside trtrade mode/i)).toBeVisible()
    expect(coverage).not.toHaveBeenCalled()
    expect(screen.getByText('No bar files are loaded.')).toBeVisible()
  })

  it('rejects a malformed report and refreshes to an empty publication without inventing missing feeds', async () => {
    const coverage = vi.fn(() => Response.json({ version: 1, rows: [] }))
      .mockImplementationOnce(() => Response.json({ version: 1, rows: [{ ...report.rows[0], day: '2026-02-31' }] }))
    installApi(coverage)
    const user = userEvent.setup()
    render(<DataCenter />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/coverage/i)
    await user.click(screen.getByRole('button', { name: 'Refresh coverage' }))
    expect(await screen.findByText(/no coverage rows/i)).toBeVisible()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('distinguishes a missing coverage file from running outside trtrade mode', async () => {
    installApi(() => new Response('Not found', { status: 404 }))
    render(<DataCenter />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/coverage.*404/i)
    expect(screen.queryByText(/outside trtrade mode/i)).not.toBeInTheDocument()
  })

  it('does not fetch or reveal coverage during Blind Replay', () => {
    const fetch = installApi(() => Response.json(report))
    useUiStore.getState().setBlindReplay(true)
    render(<DataCenter />)
    expect(screen.getByRole('status')).toHaveTextContent('Blind Replay')
    expect(fetch).not.toHaveBeenCalled()
  })
})
