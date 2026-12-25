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
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { SocialRewardsSection } from '../social-rewards-section'

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <SocialRewardsSection value='{}' />
      </SettingsPageProvider>
    </>
  )
}

it('adds a platform and saves its configured USD reward', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await userEvent.click(
    await screen.findByRole('button', { name: 'Add platform' })
  )
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Platform identifier' }),
    { target: { value: 'discord' } }
  )
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Reward amount (USD)' }),
    { target: { value: '1.25' } }
  )
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'SocialBindingRewards',
      value: '{"discord":"1.25"}',
    })
  )
})

it('asks for confirmation before removing a reward platform', async () => {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <RewardFixture /> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('textbox', { name: 'Platform identifier' })
  await userEvent.click(
    screen.getByRole('button', { name: 'Delete', hidden: true })
  )
  expect(
    await screen.findByRole('alertdialog', { name: 'Delete platform' })
  ).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(
    screen.getByRole('textbox', { name: 'Platform identifier' })
  ).toBeVisible()
})

it('places the platform controls at the bottom right and persists a disabled platform', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <DisabledRewardFixture />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  const toggle = await screen.findByRole('switch', { name: 'Enabled' })
  expect(toggle).toBeChecked()
  expect(
    screen.getByRole('button', { name: 'Delete' }).parentElement
  ).toHaveClass('justify-end')

  await userEvent.click(toggle)
  expect(screen.getByRole('switch', { name: 'Disabled' })).not.toBeChecked()
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'SocialBindingRewards',
      value:
        '{"discord":{"amount":"1","name":"Discord","logo":"","enabled":false}}',
    })
  )
})

function RewardFixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <SocialRewardsSection value='{"discord":"1"}' />
      </SettingsPageProvider>
    </>
  )
}

function DisabledRewardFixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <SocialRewardsSection value='{"discord":{"amount":"1","name":"Discord"}}' />
      </SettingsPageProvider>
    </>
  )
}
