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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { About } from '@/features/about'
import { api } from '@/lib/api'

import { PrivacyPolicy } from '../privacy-policy'

vi.mock('@/components/layout/components/public-layout', () => ({
  PublicLayout: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}))
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
afterEach(() => client.clear())
const pages = [
  { Page: About, empty: 'No About Content Set' },
  {
    Page: PrivacyPolicy,
    empty: 'The administrator has not configured a privacy policy yet.',
  },
]

it.each(pages)(
  'shows defaults only for confirmed empty content on $empty',
  async ({ Page, empty }) => {
    vi.spyOn(api, 'get')
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce({ data: { success: false, data: '' } })
      .mockResolvedValueOnce({ data: { success: true, data: ' ' } })
    render(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    for (let i = 0; i < 2; i++) {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The document could not be retrieved.'
      )
      expect(screen.queryByText(empty)).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Retry' }))
    }
    expect(await screen.findByText(empty)).toBeVisible()
    if (Page === About) {
      expect(screen.getByRole('link', { name: 'NewAPI' })).toHaveAttribute(
        'href',
        'https://github.com/QuantumNous/new-api'
      )
    }
  }
)

it.each(pages)(
  'marks cached $empty documents when the network times out and refreshes in place',
  async ({ Page }) => {
    const url = 'https://example.org/document'
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce({
        data: { success: true, data: 'https://example.org/document' },
      })
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({
        data: { success: true, data: '# Updated policy' },
      })
    render(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    )
    if (Page === About) {
      expect(await screen.findByTitle('About')).toHaveAttribute('src', url)
    } else {
      const link = await screen.findByRole('link', { name: 'View document' })
      expect(link).toHaveAttribute('href', url)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
    await act(() => client.invalidateQueries())
    expect(await screen.findByText(/Last updated/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(await screen.findByText('Updated policy')).toBeVisible()
  }
)
