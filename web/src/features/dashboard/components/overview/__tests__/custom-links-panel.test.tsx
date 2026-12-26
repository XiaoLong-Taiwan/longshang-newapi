/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { CustomLinksPanel } from '../custom-links-panel'

it('shows overview links with their independent icons and hides sidebar-only links', () => {
  const client = new QueryClient()
  client.setQueryData(['status'], {
    CustomSidebarLinks: JSON.stringify({
      groups: [
        {
          label: 'Community',
          links: [
            {
              label: 'Discord',
              url: 'https://discord.com',
              icon: 'github',
              overviewIcon: 'discord',
              overviewUrl: 'https://discord.com/overview',
              displayLocation: 'both',
            },
            {
              label: 'Sidebar only',
              url: 'https://example.com/sidebar',
            },
          ],
        },
      ],
    }),
  })

  render(
    <QueryClientProvider client={client}>
      <CustomLinksPanel />
    </QueryClientProvider>
  )

  const link = screen.getByRole('button', { name: 'Discord' })
  expect(link).toHaveAttribute('href', 'https://discord.com/overview')
  expect(link).toHaveClass('w-full', 'justify-start')
  expect(
    screen.queryByRole('button', { name: 'Sidebar only' })
  ).not.toBeInTheDocument()
  expect(link.querySelector('img')).toHaveAttribute(
    'src',
    '/icons/social/discord-black.svg'
  )
})
