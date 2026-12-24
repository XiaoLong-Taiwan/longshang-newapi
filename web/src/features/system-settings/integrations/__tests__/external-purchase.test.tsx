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
import { ExternalPurchaseSection } from '../external-purchase-section'

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <ExternalPurchaseSection value='[]' />
      </SettingsPageProvider>
    </>
  )
}

it('configures a purchase platform with a logo, fee and enabled state', async () => {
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
  for (const [name, value] of [
    ['Platform name', 'Shop'],
    ['Purchase URL', 'https://shop.example.com'],
    ['Logo image URL', 'https://shop.example.com/logo.png'],
    ['Handling fee', '3%'],
  ]) {
    fireEvent.change(screen.getByRole('textbox', { name }), {
      target: { value },
    })
  }
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  const saved = put.mock.calls[0][1] as { value: string }
  expect(JSON.parse(saved.value)).toEqual([
    expect.objectContaining({
      name: 'Shop',
      url: 'https://shop.example.com',
      logo: 'https://shop.example.com/logo.png',
      fee: '3%',
      enabled: true,
    }),
  ])
})

it('asks for confirmation before removing a purchase platform', async () => {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <FixtureWithPlatform /> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('textbox', { name: 'Platform name' })
  await userEvent.click(
    screen.getByRole('button', { name: 'Delete', hidden: true })
  )
  expect(
    await screen.findByRole('alertdialog', { name: 'Delete platform' })
  ).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('textbox', { name: 'Platform name' })).toBeVisible()
})

function FixtureWithPlatform() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <ExternalPurchaseSection value='[{"id":"shop","name":"Shop","url":"https://shop.example.com","logo":"","fee":"","enabled":true}]' />
      </SettingsPageProvider>
    </>
  )
}
