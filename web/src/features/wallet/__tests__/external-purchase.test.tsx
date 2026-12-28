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
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { OAUTH_POPUP_CALLBACK_MESSAGE } from '@/features/auth/constants'
import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { topupInfoOptions } from '../api'
import {
  ExternalPurchaseCard,
  PlatformRewardGuide,
} from '../components/external-purchase-card'
import type { TopupInfo } from '../types'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

function rewardQueryClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(STATUS_QUERY_KEY, {
    github_oauth: true,
    discord_oauth: true,
    google_oauth: true,
  })
  return client
}

it('shows platform links, fees and logos alongside cumulative binding offers', async () => {
  const info = {
    external_purchase_platforms: [
      {
        id: 'shop',
        name: 'Example shop',
        url: 'https://shop.example.com/buy',
        logo: 'https://shop.example.com/logo.png',
        fee: '3% + $0.30',
        enabled: true,
      },
      {
        id: 'hidden',
        name: 'Hidden shop',
        url: 'https://hidden.example.com',
        logo: '',
        fee: '',
        enabled: false,
      },
    ],
    social_binding_rewards: [
      { provider: 'discord', quota: 500000, claimed: true },
      { provider: 'github', quota: 1000000, claimed: false },
    ],
  } as TopupInfo
  render(
    <QueryClientProvider client={rewardQueryClient()}>
      <ExternalPurchaseCard info={info} />
    </QueryClientProvider>
  )
  expect(await screen.findByText('Example shop')).toBeVisible()
  expect(screen.getByText('Handling fee 3% + $0.30')).toBeVisible()
  const purchase = screen.getByRole('button', {
    name: /Purchase.*Example shop.*Open in new tab/,
  })
  expect(purchase).toHaveClass('min-h-10', 'px-4', 'whitespace-normal')
  expect(purchase).toHaveAttribute('href', 'https://shop.example.com/buy')
  expect(purchase).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.queryByText('Hidden shop')).not.toBeInTheDocument()
  expect(screen.queryByText('discord')).not.toBeInTheDocument()
  expect(screen.queryByText('github')).not.toBeInTheDocument()
  expect(screen.getAllByText('Platform reward')).toHaveLength(2)
  expect(screen.getByText(/Claimed/)).toBeVisible()
  expect(screen.getAllByRole('button', { name: 'Bind' })).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Bind' })).not.toHaveAttribute(
    'href'
  )
  const logo = document.querySelector('img')
  expect(logo).not.toBeNull()
  if (!logo) throw new Error('Platform logo is missing')
  expect(logo).toHaveAttribute('src', 'https://shop.example.com/logo.png')
  expect(logo).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(logo).toHaveAttribute('loading', 'lazy')
  expect(logo).toHaveClass('rounded-md', 'shrink-0')
  fireEvent.error(logo)
  expect(logo).not.toBeVisible()
  expect(screen.getByText('Example shop').closest('li')).toHaveClass(
    'min-w-0',
    'flex-wrap'
  )
  expect(screen.getByText('Example shop')).toHaveClass(
    '[overflow-wrap:anywhere]'
  )
})

it('hides the purchase section when no platforms or rewards are available', () => {
  const view = render(<ExternalPurchaseCard info={null} />)
  expect(view.container).toBeEmptyDOMElement()
})

it('shows each available platform reward in one row with its own binding action', async () => {
  localStorage.clear()
  const info = {
    social_binding_rewards: [
      {
        provider: 'discord',
        name: 'Discord',
        logo: 'https://example.com/discord.png',
        quota: 500000,
        claimed: false,
      },
      {
        provider: 'github',
        name: 'GitHub',
        quota: 1000000,
        claimed: false,
      },
      {
        provider: 'google',
        name: 'Google',
        quota: 2000000,
        claimed: true,
      },
    ],
  } as TopupInfo
  render(
    <QueryClientProvider client={rewardQueryClient()}>
      <PlatformRewardGuide userId={42} info={info} />
    </QueryClientProvider>
  )

  expect(await screen.findByText('Discord')).toBeVisible()
  expect(screen.getByText('GitHub')).toBeVisible()
  expect(screen.queryByText('Google')).not.toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Bind' })).toHaveLength(2)
  for (const action of screen.getAllByRole('button', { name: 'Bind' })) {
    expect(action).not.toHaveAttribute('href')
  }
  expect(
    screen
      .getByText('GitHub')
      .closest('li')
      ?.querySelector('[aria-hidden=true]')
  ).toHaveClass('bg-muted')
  const discordLogo = screen
    .getByText('Discord')
    .closest('li')
    ?.querySelector('img')
  if (!discordLogo) throw new Error('Discord logo is missing')
  expect(discordLogo).toHaveAttribute('src', 'https://example.com/discord.png')
  fireEvent.error(discordLogo)
  expect(
    screen
      .getByText('Discord')
      .closest('li')
      ?.querySelector('[aria-hidden=true]')
  ).toHaveClass('bg-muted')
  expect(localStorage.getItem('platform-reward-guide:42')).toBe('shown')
})

it.each(['wallet', 'guide'])(
  'binds the selected provider after password verification in the %s',
  async (surface) => {
    const client = rewardQueryClient()
    const info = {
      social_binding_rewards: [
        { provider: 'github', name: 'GitHub', quota: 500000, claimed: false },
        { provider: 'google', name: 'Google', quota: 500000, claimed: false },
      ],
    } as TopupInfo
    const userId = 42
    const previousUser = useAuthStore.getState().auth.user
    useAuthStore
      .getState()
      .auth.setUser({ id: userId, username: 'receiver', role: 1, quota: 10 })
    const claimedInfo = {
      ...info,
      social_binding_rewards: info.social_binding_rewards?.map((reward) =>
        reward.provider === 'google' ? { ...reward, claimed: true } : reward
      ),
    }
    const popup = {
      closed: false,
      location: { replace: vi.fn() },
      sessionStorage: window.sessionStorage,
      close: vi.fn(),
      postMessage: vi.fn(),
    }
    const open = vi
      .spyOn(window, 'open')
      .mockReturnValue(popup as unknown as Window)
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      switch (url) {
        case '/api/verify/methods':
          return {
            data: {
              success: true,
              data: {
                scope: 'account.binding.bind',
                methods: [{ method: 'password', available: true }],
                oauth_providers: [],
                password_encryption_enabled: false,
              },
            },
          }
        case '/api/oauth/google':
          return {
            data: {
              success: true,
              data: { reward_quota: 500000, wallet_quota: 500010 },
            },
          }
        case '/api/user/topup/info':
          return { data: { success: true, data: claimedInfo } }
        default:
          throw new Error(`Unexpected GET ${url}`)
      }
    })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: { success: false, message: 'Current password is incorrect.' },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            proof_token: 'google-proof',
            expires_at: Math.floor(Date.now() / 1000) + 300,
            method: 'password',
            scope: 'account.binding.bind',
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            flow_token: 'google-state',
            authorization_url: 'https://accounts.google.com/o/oauth2/v2/auth',
          },
        },
      })
    try {
      const user = userEvent.setup({ delay: null })
      function RewardsPage() {
        const { data } = useQuery({
          ...topupInfoOptions(userId),
          initialData: info,
        })
        return surface === 'guide' ? (
          <PlatformRewardGuide userId={userId} info={data} />
        ) : (
          <ExternalPurchaseCard info={data} />
        )
      }
      const root = createRootRoute({ component: Outlet })
      const page = createRoute({
        getParentRoute: () => root,
        path: '/',
        component: RewardsPage,
      })
      const securityPage = createRoute({
        getParentRoute: () => root,
        path: '/security',
        component: () => <p>Security page</p>,
      })
      const router = createRouter({
        routeTree: root.addChildren([page, securityPage]),
        history: createMemoryHistory({ initialEntries: ['/'] }),
      })
      render(
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      )
      const row = (await screen.findByText('Google')).closest('li')
      if (!row) throw new Error('Missing Google reward row')
      await user.click(within(row).getByRole('button', { name: 'Bind' }))
      const verification = await screen.findByRole('dialog', {
        name: 'Security verification',
      })
      const password = within(verification).getByLabelText('Password', {
        selector: 'input',
      })
      const verify = within(verification).getByRole('button', {
        name: 'Verify',
      })
      expect(verify).toBeDisabled()
      await user.type(password, 'wrong')
      expect(verify).toBeEnabled()
      await user.click(verify)
      expect(post).toHaveBeenCalledWith(
        '/api/verify',
        {
          method: 'password',
          password: 'wrong',
          scope: 'account.binding.bind',
          context: { provider: 'google' },
        },
        expect.anything()
      )
      expect(await within(verification).findByRole('alert')).toHaveTextContent(
        'Current password is incorrect.'
      )
      expect(password).toHaveValue('')
      expect(post).toHaveBeenCalledTimes(1)
      expect(open).not.toHaveBeenCalled()
      await user.type(password, 'correct')
      await user.click(verify)
      const continuation = await screen.findByRole('alertdialog', {
        name: 'Continue account binding',
      })
      expect(post).toHaveBeenNthCalledWith(
        2,
        '/api/verify',
        {
          method: 'password',
          password: 'correct',
          scope: 'account.binding.bind',
          context: { provider: 'google' },
        },
        expect.anything()
      )
      expect(post).toHaveBeenNthCalledWith(
        3,
        '/api/oauth/state',
        expect.objectContaining({ provider: 'google', intent: 'bind' }),
        expect.objectContaining({
          headers: { 'X-Security-Proof': 'google-proof' },
          singleUseAuthorization: true,
        })
      )
      await user.click(
        within(continuation).getByRole('button', { name: 'Continue' })
      )
      await waitFor(() =>
        expect(popup.location.replace).toHaveBeenCalledWith(
          'https://accounts.google.com/o/oauth2/v2/auth'
        )
      )
      const callback = new MessageEvent('message', {
        origin: window.location.origin,
        data: {
          type: OAUTH_POPUP_CALLBACK_MESSAGE,
          provider: 'google',
          intent: 'bind',
          state: 'google-state',
          code: 'provider-code',
        },
      })
      Object.defineProperty(callback, 'source', { value: popup })
      act(() => window.dispatchEvent(callback))
      if (surface === 'guide') {
        await waitFor(() =>
          expect(screen.queryByText('Google')).not.toBeInTheDocument()
        )
      } else {
        expect(await within(row).findByText(/Claimed/)).toBeVisible()
      }
      expect(get).toHaveBeenCalledWith(
        '/api/oauth/google',
        expect.objectContaining({
          singleUseAuthorization: true,
          params: expect.objectContaining({
            state: 'google-state',
            code: 'provider-code',
          }),
        })
      )
      expect(useAuthStore.getState().auth.user?.quota).toBe(500010)
      expect(router.state.location.pathname).toBe('/')
    } finally {
      cleanup()
      client.clear()
      useAuthStore.getState().auth.setUser(previousUser)
    }
  }
)
