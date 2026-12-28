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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'

import { getApiKeys } from '@/features/keys/api'

import { WebChatLink } from '../web-chat-link'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, ...props }: ComponentProps<'a'> & { to: string }) => (
    <a href={to} {...props} />
  ),
}))
vi.mock('@/hooks/use-sidebar-config', () => ({
  useIsSidebarModuleVisible: () => true,
}))
vi.mock('@/stores/auth-store', () => ({ useAuthStore: () => 123 }))
vi.mock('@/features/keys/api', () => ({
  getApiKeys: vi.fn(),
  fetchTokenKey: vi.fn(),
}))
function mount(url: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <WebChatLink
        preset={{ id: '1', name: 'Example', type: 'web', url }}
        serverAddress='https://api.example.org'
      />
    </QueryClientProvider>
  )
}
it('hides raw errors and supports retry when the key service recovers without active keys', async () => {
  const user = userEvent.setup()
  vi.mocked(getApiKeys)
    .mockRejectedValueOnce(new Error('private-value'))
    .mockResolvedValueOnce({
      success: true,
      data: { items: [], total: 0, page: 1, page_size: 50 },
    })
  mount('https://chat.example.org/?key={key}')
  expect(await screen.findByText('Failed to load API keys')).toBeVisible()
  expect(screen.queryByText('private-value')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('link', { name: 'API Keys' })).toHaveAttribute(
    'href',
    '/keys'
  )
  expect(
    screen.getByRole('link', { name: 'Return to dashboard' })
  ).toBeVisible()
})
it('shows a usable return link for a malformed web preset', () => {
  mount('http://')
  expect(
    screen.getByRole('link', { name: 'Return to dashboard' })
  ).toBeVisible()
  expect(document.querySelector('iframe')).toBeNull()
})
it('labels a valid embedded page', () => {
  mount('https://chat.example.org/')
  expect(screen.getByTitle('Chat preset · Example')).toHaveAttribute(
    'src',
    'https://chat.example.org/'
  )
})
