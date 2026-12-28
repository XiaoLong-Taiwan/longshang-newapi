import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { DataTablePage } from '../data-table-page'

const columns = [{ accessorKey: 'name', header: 'Log entry' }]
const data = [{ name: 'Request completed' }]

function Fixture(props: { fixedHeight: boolean }) {
  // eslint-disable-next-line react/incompatible-library -- TanStack Table updates its stable instance in place.
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <DataTablePage
      table={table}
      columns={columns}
      fixedHeight={props.fixedHeight}
      showPagination={false}
      toolbar={<div>Log filters</div>}
      mobile={<div>Mobile log entries</div>}
    />
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each([true, false])(
  'uses a separate mobile list scroller only when fixedHeight=%s is enabled',
  (fixedHeight) => {
    const original = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...original(query),
      matches: query === '(width < 40rem)',
    }))

    render(<Fixture fixedHeight={fixedHeight} />)

    const list = screen.getByText('Mobile log entries').parentElement
    if (fixedHeight) {
      expect(list).toHaveClass('overflow-y-auto')
      expect(list?.parentElement).toHaveClass('h-full')
    } else {
      expect(list).not.toHaveClass('overflow-y-auto')
      expect(list?.parentElement).not.toHaveClass('h-full')
    }
    expect(list?.parentElement).toContainElement(
      screen.getByText('Log filters')
    )
  }
)

it.each([true, false])(
  'uses a sticky desktop table header only when fixedHeight=%s is enabled',
  (fixedHeight) => {
    const original = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...original(query),
      matches: false,
    }))

    render(<Fixture fixedHeight={fixedHeight} />)

    const header = screen.getByRole('columnheader').closest('thead')
    if (fixedHeight) {
      expect(header).toHaveClass('sticky')
    } else {
      expect(header).not.toHaveClass('sticky')
    }
  }
)
