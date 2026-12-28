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
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, onTestFinished, vi } from 'vitest'

import { Button } from '@/components/ui/button'

import { StaticDataTable } from '../static-data-table'

it('keeps identifiers and actions together and exposes details at narrow container widths', async () => {
  const user = userEvent.setup()
  const edit = vi.fn()
  let resize: (width: number) => void = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class extends ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        super(callback)
        this.observe = (element) => {
          if (element.parentElement?.getAttribute('data-test') !== 'table') {
            return
          }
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
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  render(
    <StaticDataTable
      containerProps={
        { 'data-test': 'table' } as React.HTMLAttributes<HTMLDivElement>
      }
      data={['first', 'last']}
      columns={[
        { id: 'name', header: 'Group', cell: (row) => row },
        { id: 'state', header: 'State', cell: () => 'Enabled' },
        { id: 'limit', header: 'Limit', cell: () => '10,000' },
        {
          id: 'actions',
          header: 'Actions',
          cell: (row) => <Button onClick={() => edit(row)}>Edit</Button>,
        },
      ]}
      compact={{
        minWidth: 620,
        title: 'name',
        summary: ['state'],
        actions: 'actions',
      }}
    />
  )
  expect(screen.getByRole('table')).toBeVisible()
  act(() => resize(300))
  const card = within(screen.getAllByRole('listitem')[1])
  expect(card.getByText('last')).toBeVisible()
  expect(card.getByText('Enabled')).toBeVisible()
  expect(card.queryByText('10,000')).toBeNull()
  await user.click(card.getByRole('button', { name: 'Details' }))
  expect(card.getByText('10,000')).toBeVisible()
  await user.click(card.getByRole('button', { name: 'Edit' }))
  expect(edit).toHaveBeenCalledWith('last')
  act(() => resize(620))
  expect(screen.getByRole('table')).toBeVisible()
  expect(screen.queryByRole('list')).toBeNull()
})

it('displays an opted-in empty message outside the wide table', () => {
  render(
    <StaticDataTable
      data={[]}
      columns={[]}
      emptyContent='Nothing yet'
      compact={{ minWidth: 620, title: 'group' }}
    />
  )
  expect(screen.getByText('Nothing yet')).toBeVisible()
  expect(screen.queryByRole('table')).toBeNull()
})
