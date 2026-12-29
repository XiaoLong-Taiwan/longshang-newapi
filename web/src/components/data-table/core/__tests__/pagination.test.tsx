/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
/* eslint-disable react/incompatible-library */
import {
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, onTestFinished, vi } from 'vitest'

import { DataTablePagination } from '../pagination'

const rows = [{ id: 1 }, { id: 2 }, { id: 3 }]
const emptyRows: { id: number }[] = []

function Fixture(props: {
  empty?: boolean
  compact?: boolean
  many?: boolean
}) {
  const table = useReactTable({
    data: props.empty ? emptyRows : rows,
    pageCount: props.many ? 42 : undefined,
    manualPagination: props.many,
    columns: [{ accessorKey: 'id' }],
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageIndex: 0, pageSize: 2 } },
  })
  return <DataTablePagination table={table} compact={props.compact} />
}
it('moves between pages in compact mode and disables the boundary actions', async () => {
  const user = userEvent.setup()
  render(<Fixture compact />)
  expect(screen.getByText('1 / 2')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  expect(screen.getByText('2 / 2')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Go to previous page' }))
  expect(screen.getByText('1 / 2')).toBeVisible()
})
it('hides navigation for empty results and only offers page size for a single page', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<Fixture empty compact />)
  expect(screen.queryByRole('navigation')).toBeNull()
  rerender(<Fixture />)
  await user.click(screen.getByRole('combobox'))
  await user.click(await screen.findByRole('option', { name: '10' }))
  expect(screen.getByRole('combobox')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Go to next page' })).toBeNull()
})
it('keeps page controls visible when the result count is smaller than the selected page size', () => {
  render(<Fixture />)
  expect(screen.getByText('3')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Go to page 1' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeEnabled()
})
it('keeps page size selection available in the default layout', () => {
  render(<Fixture />)
  expect(screen.getByRole('combobox')).toBeVisible()
})

it('switches to compact navigation in a narrow footer without losing the current page or size picker', async () => {
  const user = userEvent.setup()
  let resize: (width: number) => void = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class extends ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        super(callback)
        this.observe = (element) => {
          if (element.tagName === 'NAV') {
            resize = (width) =>
              callback(
                [
                  {
                    target: element,
                    contentRect: { width },
                  } as ResizeObserverEntry,
                ],
                this
              )
          }
        }
      }
    }
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  render(<Fixture />)
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  act(() => resize(315))
  expect(screen.getByText('2 / 2')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Rows per page' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Go to page 2' })
  ).not.toBeInTheDocument()
  act(() => resize(825))
  expect(screen.getByRole('button', { name: 'Go to page 2' })).toHaveAttribute(
    'aria-current',
    'page'
  )
})

it('allows a keyboard jump in compact mode and rejects out-of-range pages', async () => {
  const user = userEvent.setup()
  render(<Fixture many compact />)
  const input = screen.getByRole('textbox', { name: 'Jump to page' })
  await user.type(input, '99{Enter}')
  expect(screen.getByText('1 / 42')).toBeVisible()
  await user.clear(input)
  await user.type(input, '12{Enter}')
  expect(screen.getByText('12 / 42')).toBeVisible()
})

it('only shows fixed-size pagination when the results span multiple pages', async () => {
  const user = userEvent.setup()
  const onPageIndexChange = vi.fn()
  const props = { compact: true, pageIndex: 0, onPageIndexChange }
  const { rerender } = render(
    <DataTablePagination {...props} rowCount={0} pageCount={0} />
  )
  expect(screen.queryByRole('navigation')).toBeNull()
  rerender(<DataTablePagination {...props} rowCount={10} pageCount={1} />)
  expect(screen.queryByRole('navigation')).toBeNull()
  rerender(<DataTablePagination {...props} rowCount={11} pageCount={2} />)
  expect(screen.getByText(/\b11$/)).toBeVisible()
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  expect(onPageIndexChange).toHaveBeenCalledWith(1)
  rerender(
    <DataTablePagination {...props} rowCount={11} pageCount={2} pageIndex={1} />
  )
  expect(screen.getByText('2 / 2')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Go to previous page' }))
  expect(onPageIndexChange).toHaveBeenLastCalledWith(0)
})

it('uses zero-based indices for controlled page buttons and keyboard jumps', async () => {
  const user = userEvent.setup()
  const onPageIndexChange = vi.fn()
  render(
    <DataTablePagination
      rowCount={50}
      pageCount={5}
      pageIndex={1}
      onPageIndexChange={onPageIndexChange}
    />
  )
  expect(screen.getByRole('button', { name: 'Go to page 2' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  await user.click(screen.getByRole('button', { name: 'Go to page 5' }))
  expect(onPageIndexChange).toHaveBeenCalledWith(4)
  await user.type(
    screen.getByRole('textbox', { name: 'Jump to page' }),
    '3{Enter}'
  )
  expect(onPageIndexChange).toHaveBeenLastCalledWith(2)
})
