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
import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'

import { useDataTable } from '../use-data-table'

it('drops selected IDs when leaving a page or changing filters, not when resizing columns', () => {
  const data = [{ id: 'a' }, { id: 'b' }]
  const columns = [{ accessorKey: 'id' }]
  const { result, rerender } = renderHook(
    ({ page, filter }) =>
      useDataTable({
        data,
        columns,
        getRowId: (row) => row.id,
        manualPagination: true,
        totalCount: 4,
        enableRowSelection: true,
        pagination: { pageIndex: page, pageSize: 2 },
        globalFilter: filter,
        initialColumnVisibility: { id: false },
      }),
    { initialProps: { page: 0, filter: '' } }
  )
  const table = result.current.table
  act(() => table.getRow('a').toggleSelected())
  act(() => table.setColumnVisibility({ id: true }))
  act(() => table.resetColumnVisibility())
  expect(table.getColumn('id')?.getIsVisible()).toBe(false)
  expect(table.getState().rowSelection).toEqual({ a: true })
  rerender({ page: 1, filter: '' })
  rerender({ page: 0, filter: '' })
  expect(table.getState().rowSelection).toEqual({})
  act(() => table.getRow('b').toggleSelected())
  rerender({ page: 0, filter: 'b' })
  expect(table.getState().rowSelection).toEqual({})
})
