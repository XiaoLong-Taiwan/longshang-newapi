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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { Stats } from '../components/sections/stats'

it('shares four equal columns on wide screens and gives the API address its own row on narrow screens', () => {
  render(
    <Stats
      catalog={{ models: 38, vendors: 2 }}
      monitors={[]}
      siteStatus={{ server_address: 'https://lshng.com' }}
    />
  )

  const metrics = screen.getByText('Models').closest('dl')
  expect(metrics).toContainElement(screen.getByText('Providers'))
  expect(metrics).toContainElement(screen.getByText('Site API'))
  expect(metrics).toHaveClass(
    'grid',
    'grid-flow-col',
    'auto-cols-fr',
    '@4xl/stats:contents'
  )
  const card = metrics?.parentElement
  expect(card).toHaveClass('grid', 'auto-cols-fr', '@4xl/stats:grid-flow-col')
  const address = card?.lastElementChild
  expect(address).toHaveClass(
    'border-t',
    '@4xl/stats:border-t-0',
    '@4xl/stats:border-l'
  )
  expect(address).toContainElement(screen.getByText('https://lshng.com/v1'))
  expect(address).toContainElement(
    screen.getByRole('button', { name: 'Copy API URL' })
  )
})

it('shows and copies the same complete API URL even when a long gateway path needs to wrap', async () => {
  const user = userEvent.setup()
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined)
  const url = 'https://gateway.example/long-tenant-name/compatible/openai/v1'
  render(
    <Stats
      monitors={[]}
      siteStatus={{ server_address: `${url}/?ignored=true` }}
    />
  )

  const value = screen.getByText(url, { selector: 'code' })
  expect(value).toBeVisible()
  expect(value).toHaveClass('[overflow-wrap:anywhere]')
  expect(value).not.toHaveClass('truncate')
  await user.click(screen.getByRole('button', { name: 'Copy API URL' }))
  expect(write).toHaveBeenCalledWith(url)
})
