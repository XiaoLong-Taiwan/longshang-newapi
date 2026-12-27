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
import { render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'

import { useDashboardContentVisibility } from '../../../hooks/use-status-data'
import { CustomLinksPanel } from '../custom-links-panel'

function DashboardLinks() {
  const { customLinkGroups, customLinkTitle } = useDashboardContentVisibility()
  return <CustomLinksPanel groups={customLinkGroups} title={customLinkTitle} />
}

it('uses the configured overview title and displays each custom image in its original colors', () => {
  const client = new QueryClient()
  const title = '官方社群與支援'.repeat(12)
  client.setQueryData(['status'], {
    CustomSidebarLinks: JSON.stringify({
      overviewTitle: `  ${title}  `,
      groups: [
        {
          label: 'Community',
          links: [
            {
              label: 'News',
              url: 'https://example.com/news',
              icon: 'telegram',
              iconColor: 'white',
              overviewIcon: 'https://example.com/news.png',
              displayLocation: 'both',
            },
            {
              label: 'Chat',
              url: 'https://example.com/chat',
              overviewIcon: 'https://example.com/chat.svg',
              displayLocation: 'overview',
            },
          ],
        },
      ],
    }),
  })
  render(
    <QueryClientProvider client={client}>
      <DashboardLinks />
    </QueryClientProvider>
  )

  expect(screen.getByText(title)).toHaveClass('wrap-anywhere')
  expect(screen.queryByText('Custom links')).not.toBeInTheDocument()
  for (const [name, file] of [
    ['News', 'news.png'],
    ['Chat', 'chat.svg'],
  ]) {
    const link = screen.getByRole('button', { name })
    const image = within(link).getByRole('presentation', { hidden: true })
    expect(image).toHaveAttribute('src', `https://example.com/${file}`)
    expect(image).toHaveAttribute('loading', 'eager')
    expect(image).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(image).not.toHaveClass('brightness-0')
  }
})

it('uses the shared URL and independent icon only for links enabled on the overview', () => {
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
              overviewUrl: 'https://discord.com/invite/community',
              displayLocation: 'both',
            },
            {
              label: 'Status',
              url: 'https://status.example.com',
              overviewUrl: 'javascript:alert(1)',
              displayLocation: 'overview',
            },
            {
              label: 'Sidebar only',
              url: 'https://example.com/sidebar',
            },
            {
              label: 'Hidden',
              url: 'https://example.com/hidden',
              displayLocation: 'none',
            },
          ],
        },
        {
          label: 'Support',
          icon: 'telegram',
          links: [
            {
              label: 'Technical support and integration documentation',
              url: 'https://example.com/docs',
              displayLocation: 'overview',
            },
          ],
        },
      ],
    }),
  })

  render(
    <QueryClientProvider client={client}>
      <DashboardLinks />
    </QueryClientProvider>
  )

  expect(screen.getByText('Custom links')).toBeVisible()
  const link = screen.getByRole('button', { name: 'Discord' })
  expect(
    within(screen.getByRole('region', { name: 'Community' })).getByText(
      'Discord'
    )
  ).toBeVisible()
  const support = screen.getByRole('region', { name: 'Support' })
  expect(
    within(support).getByText('Technical support and integration documentation')
  ).toHaveClass('whitespace-normal')
  expect(within(support).queryByText('Discord')).not.toBeInTheDocument()
  expect(link).toHaveAttribute('href', 'https://discord.com')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.getByRole('button', { name: 'Status' })).toHaveAttribute(
    'href',
    'https://status.example.com'
  )
  expect(link).toHaveClass('w-full', 'justify-start')
  expect(
    screen.queryByRole('button', { name: 'Sidebar only' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Hidden' })
  ).not.toBeInTheDocument()
  const logo = within(link).getByRole('presentation', { hidden: true })
  expect(logo).toHaveAttribute(
    'src',
    expect.stringMatching(/^data:image\/svg\+xml/)
  )
  expect(logo).toHaveClass('dark:invert')
})
