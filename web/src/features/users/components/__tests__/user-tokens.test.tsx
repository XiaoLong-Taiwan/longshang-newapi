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
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { UserTokensDialog } from '../user-tokens-dialog'
import { UsersProvider } from '../users-provider'

afterEach(() => vi.restoreAllMocks())

function prepareVerification() {
  const scope = 'admin.user.token.manage'
  vi.mocked(api.get).mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        scope,
        methods: [{ method: '2fa', available: true }],
        oauth_providers: [],
        password_encryption_enabled: false,
      },
    },
  })
  vi.mocked(api.post).mockImplementationOnce(async () => ({
    data: {
      success: true,
      data: {
        scope,
        proof_token: 'key-proof',
        method: '2fa',
        expires_at: Math.floor(Date.now() / 1000) + 60,
      },
    },
  }))
}

async function verifyKeyChange() {
  await userEvent.type(
    await screen.findByLabelText('Authenticator code or backup code'),
    '123456'
  )
  await userEvent.click(screen.getByRole('button', { name: 'Verify' }))
}

function renderTokens() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <UsersProvider>
        <UserTokensDialog
          open
          onOpenChange={() => undefined}
          user={{ id: 7, username: 'managed-user' }}
        />
      </UsersProvider>
    </QueryClientProvider>
  )
}

it('allows disabling the selected user key and refreshes its visible status', async () => {
  const user = userEvent.setup()
  let enabled = true
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 21,
            name: 'Production key',
            key: 'abcd**********wxyz',
            status: enabled ? 1 : 2,
          },
        ],
        total: 1,
      },
    },
  }))
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    enabled = false
    return { data: { success: true } }
  })
  renderTokens()
  await screen.findByText('Production key')
  expect(screen.getByText('sk-abcd**********wxyz')).toBeVisible()
  const actions = screen.getByRole('button', { name: 'Disable' }).closest('td')
  expect(actions).toHaveClass('sticky', 'bg-inherit', 'right-0')
  expect(screen.getByText('Production key')).toHaveClass(
    '[overflow-wrap:anywhere]'
  )
  prepareVerification()
  await user.click(screen.getByRole('button', { name: 'Disable' }))
  await verifyKeyChange()
  await screen.findByText('Disabled')
  expect(post).toHaveBeenCalledWith(
    '/api/verify',
    expect.objectContaining({
      scope: 'admin.user.token.manage',
      context: { user_id: 7, token_id: 21, action: 'disable' },
    }),
    expect.anything()
  )
  expect(post).toHaveBeenCalledWith(
    '/api/user/7/tokens/21',
    { action: 'disable' },
    {
      headers: { 'X-Security-Proof': 'key-proof' },
      singleUseAuthorization: true,
    }
  )
})

it('requires confirmation before deleting a key and shows the empty list after success', async () => {
  const user = userEvent.setup()
  let items = [{ id: 21, name: 'Production key', key: 'masked', status: 1 }]
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: { items, total: items.length } },
  }))
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    items = []
    return { data: { success: true } }
  })
  renderTokens()
  await screen.findByText('Production key')
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(post).not.toHaveBeenCalled()
  prepareVerification()
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete',
    })
  )
  await verifyKeyChange()
  await screen.findByText('No API keys found')
  expect(post).toHaveBeenCalledWith(
    '/api/verify',
    expect.objectContaining({
      scope: 'admin.user.token.manage',
      context: { user_id: 7, token_id: 21, action: 'delete' },
    }),
    expect.anything()
  )
  expect(post).toHaveBeenCalledWith(
    '/api/user/7/tokens/21',
    { action: 'delete' },
    {
      headers: { 'X-Security-Proof': 'key-proof' },
      singleUseAuthorization: true,
    }
  )
})

it('retries a failed listing and exposes the server result', async () => {
  const user = userEvent.setup()
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValue({
      data: { success: true, data: { items: [], total: 0 } },
    })
  renderTokens()
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() =>
    expect(screen.getByText('No API keys found')).toBeVisible()
  )
  expect(get).toHaveBeenCalledTimes(2)
})

it('returns to the previous page after deleting its last key', async () => {
  const user = userEvent.setup()
  let deleted = false
  vi.spyOn(api, 'get').mockImplementation(async (_url, config) => {
    let items = [{ id: 21, name: 'First page key', key: 'masked', status: 1 }]
    const params = config?.params as { p?: number } | undefined
    if (params?.p === 2) {
      items = deleted
        ? []
        : [{ id: 22, name: 'Last page key', key: 'masked', status: 1 }]
    }
    return {
      data: { success: true, data: { items, total: deleted ? 10 : 11 } },
    }
  })
  vi.spyOn(api, 'post').mockImplementation(async () => {
    deleted = true
    return { data: { success: true } }
  })
  renderTokens()
  await screen.findByText('First page key')
  expect(screen.getByRole('navigation', { name: 'Page' })).toHaveTextContent(
    '1 / 2'
  )
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await screen.findByText('Last page key')
  expect(screen.getByRole('navigation', { name: 'Page' })).toHaveTextContent(
    '2 / 2'
  )
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  prepareVerification()
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete',
    })
  )
  await verifyKeyChange()
  await screen.findByText('First page key')
  expect(
    screen.queryByRole('button', { name: 'Go to previous page' })
  ).not.toBeInTheDocument()
})

it('leaves an API key disabled when the operator cancels verification', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [{ id: 21, name: 'Production key', key: 'masked', status: 2 }],
        total: 1,
      },
    },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  renderTokens()
  await screen.findByText('Production key')
  prepareVerification()
  await user.click(screen.getByRole('button', { name: 'Enable' }))
  await screen.findByLabelText('Authenticator code or backup code')
  await user.keyboard('{Escape}')
  expect(await screen.findByText('Disabled')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
})
