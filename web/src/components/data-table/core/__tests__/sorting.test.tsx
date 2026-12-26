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
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { Table } from '@/components/ui/table'

import { DataTableHeader } from '../data-table-header'

const rows = [{ name: 'Channel' }]
function Fixture() {
  // eslint-disable-next-line react/incompatible-library
  const table = useReactTable({
    data: rows,
    columns: [{ accessorKey: 'name', header: 'Name' }],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <Table>
      <DataTableHeader table={table} />
    </Table>
  )
}

it('announces the primary sort direction and lets the user clear sorting from the header', async () => {
  const user = userEvent.setup()
  render(<Fixture />)
  const head = screen.getByRole('columnheader')
  const trigger = screen.getByRole('button', { name: 'Name' })
  trigger.focus()
  await user.keyboard('{Enter}')
  await user.click(await screen.findByRole('menuitem', { name: 'Desc' }))
  expect(head).toHaveAttribute('aria-sort', 'descending')
  await user.click(trigger)
  await user.click(
    await screen.findByRole('menuitem', { name: 'Clear sorting' })
  )
  expect(head).not.toHaveAttribute('aria-sort')
})
