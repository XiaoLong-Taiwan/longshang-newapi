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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { HEADER_NAV_DEFAULT, serializeHeaderNavModules } from '../config'
import { HeaderNavigationSection } from '../header-navigation-section'

function NavigationSettings() {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setActions} />
      <SettingsPageProvider actionsContainer={actions}>
        <HeaderNavigationSection
          config={HEADER_NAV_DEFAULT}
          initialSerialized={serializeHeaderNavModules(HEADER_NAV_DEFAULT)}
        />
      </SettingsPageProvider>
    </>
  )
}

test('edits and saves the navigation switches without a role preview', async () => {
  const user = userEvent.setup()
  const client = new QueryClient()
  client.setQueryData(['status'], {})
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(
    <QueryClientProvider client={client}>
      <NavigationSettings />
    </QueryClientProvider>
  )

  expect(screen.queryByText('Preview')).not.toBeInTheDocument()
  const models = screen.getByRole('switch', { name: 'Model Square' })
  const requireLogin = screen.getByRole('switch', {
    name: 'Require login to view models',
  })
  await user.click(models)
  expect(requireLogin).toHaveAttribute('data-disabled')
  await user.click(screen.getByRole('button', { name: 'Reset to default' }))
  expect(requireLogin).not.toHaveAttribute('data-disabled')

  await user.click(requireLogin)
  await user.click(screen.getByRole('switch', { name: 'Group status' }))
  await user.click(screen.getByRole('button', { name: 'Save navigation' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'HeaderNavModules',
      value: JSON.stringify({
        ...HEADER_NAV_DEFAULT,
        groupHealth: false,
        pricing: { enabled: true, requireAuth: true },
      }),
    })
  )
  client.clear()
})
