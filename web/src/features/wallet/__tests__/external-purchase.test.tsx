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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, fireEvent } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

import {
  ExternalPurchaseCard,
  PlatformRewardGuide,
} from '../components/external-purchase-card'
import type { TopupInfo } from '../types'

afterEach(() => localStorage.clear())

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
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <ExternalPurchaseCard info={info} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(<RouterProvider router={router} />)
  expect(await screen.findByText('Example shop')).toBeVisible()
  expect(screen.getByText('Handling fee 3% + $0.30')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Purchase' })).toHaveAttribute(
    'href',
    'https://shop.example.com/buy'
  )
  expect(screen.getByRole('button', { name: 'Purchase' })).toHaveAttribute(
    'rel',
    'noopener noreferrer'
  )
  expect(screen.queryByText('Hidden shop')).not.toBeInTheDocument()
  expect(screen.queryByText('discord')).not.toBeInTheDocument()
  expect(screen.queryByText('github')).not.toBeInTheDocument()
  expect(screen.getAllByText('Platform reward')).toHaveLength(2)
  expect(screen.getByText(/Claimed/)).toBeVisible()
  expect(screen.getAllByRole('button', { name: 'Bind' })).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Bind' })).toHaveAttribute(
    'href',
    '/security#binding-github'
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
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <PlatformRewardGuide userId={42} info={info} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })

  render(<RouterProvider router={router} />)

  expect(await screen.findByText('Discord')).toBeVisible()
  expect(screen.getByText('GitHub')).toBeVisible()
  expect(screen.queryByText('Google')).not.toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Bind' })).toHaveLength(2)
  expect(
    screen
      .getAllByRole('button', { name: 'Bind' })
      .map((button) => button.getAttribute('href'))
  ).toEqual(['/security#binding-discord', '/security#binding-github'])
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
