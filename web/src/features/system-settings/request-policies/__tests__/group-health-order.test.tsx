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
  createRouter,
  createMemoryHistory,
  createRootRoute,
  RouterContextProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { defaultRequestPolicySettings } from '../defaults'
import { GroupHealthSection } from '../group-health-section'

const standard = { group: 'standard', name: 'Standard', model: 'alpha' }
const premium = { group: 'premium', name: 'Premium', model: 'beta' }

function Fixture() {
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
  )
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const [client] = useState(() => {
    const query = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } },
    })
    query.setQueryData(['group-health-targets'], {
      premium: ['beta'],
      standard: ['alpha', 'gamma'],
    })
    return query
  })
  return (
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <SettingsPageProvider actionsContainer={actions}>
          <div ref={setActions} />
          <GroupHealthSection
            defaultValues={{
              ...defaultRequestPolicySettings,
              GroupHealthMonitors: [standard, premium],
            }}
          />
        </SettingsPageProvider>
      </RouterContextProvider>
    </QueryClientProvider>
  )
}

it('lets admins refresh the group list without channel or model shortcuts', async ({
  onTestFinished,
}) => {
  const previous = useAuthStore.getState()
  onTestFinished(() => useAuthStore.setState(previous, true))
  previous.auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { standard: ['alpha'], premium: ['beta'] } },
  })
  render(<Fixture />)

  const list = within(screen.getByRole('tabpanel', { name: 'List' }))
  expect(list.queryByText('Channels')).not.toBeInTheDocument()
  expect(list.queryByText('Models')).not.toBeInTheDocument()
  await user.click(list.getByRole('button', { name: 'Refresh' }))
  expect(get).toHaveBeenCalledWith(
    '/api/option/group_health_targets',
    expect.anything()
  )
})

it('keeps edits and models with their groups when moving by keyboard and saving the public order', async () => {
  const user = userEvent.setup()
  const save = vi.spyOn(api, 'patch').mockResolvedValue({
    data: { success: true, data: { options: {} } },
  })
  render(<Fixture />)
  const first = within(screen.getAllByRole('listitem')[0])
  await user.type(first.getByRole('textbox', { name: 'Public alias' }), ' +')
  await user.click(first.getByRole('combobox', { name: 'Idle check model' }))
  await user.click(await screen.findByRole('option', { name: 'gamma' }))
  const handle = first.getByRole('button', { name: 'Drag standard to reorder' })
  expect(handle).toHaveClass('touch-none', 'cursor-grab')
  handle.focus()
  await user.keyboard('{ArrowUp}{ArrowDown}{ArrowDown}')
  expect(handle).toHaveFocus()
  const last = within(screen.getAllByRole('listitem')[1])
  expect(last.getByRole('textbox', { name: 'Public alias' })).toHaveValue(
    'Standard +'
  )
  expect(last.getByRole('combobox', { name: 'Idle check model' })).toHaveValue(
    'gamma'
  )
  expect(
    last.getByRole('button', { name: 'Move standard down' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('/api/option/request_policy', {
      options: {
        GroupHealthMonitors: JSON.stringify([
          premium,
          { ...standard, name: 'Standard +', model: 'gamma' },
        ]),
      },
    })
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
  )
  await user.click(screen.getByRole('button', { name: 'Move premium down' }))
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(
    screen.getAllByRole('textbox', { name: 'Public alias' })[0]
  ).toHaveValue('Premium')
})

it('disables boundary moves and reorder controls while saving, and preserves the new order on failure', async () => {
  const user = userEvent.setup()
  let rejectSave!: (error: Error) => void
  const pending = new Promise<never>((_, reject) => {
    rejectSave = reject
  })
  const patch = vi.spyOn(api, 'patch').mockReturnValueOnce(pending)
  render(<Fixture />)
  expect(
    screen.getByRole('button', { name: 'Move standard up' })
  ).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Move premium down' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Move premium up' }))
  const save = screen.getByRole('button', { name: 'Save Changes' })
  await user.click(save)
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith('/api/option/request_policy', {
      options: { GroupHealthMonitors: JSON.stringify([premium, standard]) },
    })
  )
  expect(
    screen.getByRole('button', { name: 'Drag premium to reorder' })
  ).toBeDisabled()
  const down = screen.getByRole('button', { name: 'Move premium down' })
  expect(down).toBeDisabled()
  rejectSave(new Error('Save failed'))
  await waitFor(() => expect(save).toBeEnabled())
  expect(down).toBeEnabled()
  expect(
    screen.getAllByRole('textbox', { name: 'Public alias' })[0]
  ).toHaveValue('Premium')
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(
    screen.getAllByRole('textbox', { name: 'Public alias' })[0]
  ).toHaveValue('Standard')
  expect(save).toBeDisabled()
})

it('moves directly, restores a deletion and preserves other draft fields', async () => {
  const user = userEvent.setup()
  render(<Fixture />)
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Position of premium' }),
    '1'
  )
  expect(
    screen.getAllByRole('textbox', { name: 'Public alias' })[0]
  ).toHaveValue('Premium')
  await user.click(screen.getAllByRole('button', { name: 'Remove' })[0])
  await user.type(
    screen.getByRole('textbox', { name: 'Public alias' }),
    ' updated'
  )
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  expect(
    screen.getAllByRole('textbox', { name: 'Public alias' })[1]
  ).toHaveValue('Standard updated')
  await user.click(screen.getAllByRole('button', { name: 'Remove' })[0])
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})
