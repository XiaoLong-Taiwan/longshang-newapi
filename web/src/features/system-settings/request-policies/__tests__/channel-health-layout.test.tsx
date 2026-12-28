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
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { ChannelHealthSection } from '../channel-health-section'
import { defaultRequestPolicySettings } from '../defaults'
import { getPolicySectionContent } from '../section-registry'

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ['/'] }),
})
let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  client.clear()
})

function show() {
  render(
    <QueryClientProvider client={client}>
      <ChannelHealthSection defaultValues={defaultRequestPolicySettings} />
    </QueryClientProvider>
  )
}

function formItemOf(control: HTMLElement) {
  return control.closest('[data-slot=form-item]')
}

describe('channel health layout', () => {
  it('nests only the test mode and interval under the scheduled channel tests switch', () => {
    show()
    const options = screen.getByRole('group', {
      name: 'Scheduled test options',
    })
    expect(within(options).getByRole('combobox')).toBeVisible()
    expect(
      within(options).getByRole('spinbutton', {
        name: 'Test interval (minutes)',
      })
    ).toBeVisible()
    expect(
      within(options).queryByRole('spinbutton', {
        name: 'Channel test concurrency',
      })
    ).not.toBeInTheDocument()
    expect(within(options).queryByRole('switch')).not.toBeInTheDocument()
  })

  it('marks every switch row as full width so it never shares a grid row with an input', () => {
    show()
    for (const name of [
      'Scheduled channel tests',
      'Re-enable on success',
      'Disable on failure',
    ]) {
      expect(formItemOf(screen.getByRole('switch', { name }))).toHaveAttribute(
        'data-settings-form-span',
        'full'
      )
    }
  })

  it('lays out the auto-disable switch, inputs and keyword list in one shared grid', () => {
    show()
    const grid = formItemOf(
      screen.getByRole('switch', { name: 'Disable on failure' })
    )?.parentElement
    expect(grid).toHaveAttribute('data-settings-form-span', 'full')
    for (const control of [
      screen.getByRole('spinbutton', {
        name: 'Health check timeout threshold (seconds)',
      }),
      screen.getByRole('textbox', { name: 'Auto-disable status codes' }),
      screen.getByRole('textbox', { name: 'Failure keywords' }),
    ]) {
      expect(formItemOf(control)?.parentElement).toBe(grid)
    }
  })
})

it('validates the idle check schedule, saves zero retries and resets to the saved values', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
  const patch = vi
    .spyOn(api, 'patch')
    .mockResolvedValue({ data: { success: true, data: { options: {} } } })
  const actions = document.createElement('div')
  document.body.appendChild(actions)
  try {
    render(
      <QueryClientProvider client={client}>
        <RouterContextProvider router={router}>
          <SettingsPageProvider actionsContainer={actions}>
            {getPolicySectionContent('group-health', {
              ...defaultRequestPolicySettings,
              GroupHealthIntervalMinutes: 12,
              GroupHealthRetryCount: 2,
              GroupHealthRetryIntervalSeconds: 3,
            })}
          </SettingsPageProvider>
        </RouterContextProvider>
      </QueryClientProvider>
    )
    const listTab = await screen.findByRole('tab', {
      name: 'List',
      selected: true,
    })
    const settingsTab = screen.getByRole('tab', { name: 'Settings' })
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    await user.click(settingsTab)
    expect(settingsTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText(/Up to 3 attempts, 6 s total wait/)).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Add group' })
    ).not.toBeInTheDocument()
    const interval = await screen.findByRole('spinbutton', {
      name: 'Monitoring interval (minutes)',
    })
    const count = screen.getByRole('spinbutton', { name: 'Retries on failure' })
    const delay = screen.getByRole('spinbutton', {
      name: 'Retry interval (seconds)',
    })
    expect(interval).toHaveValue(12)
    expect(count).toHaveValue(2)
    expect(delay).toHaveValue(3)
    const save = screen.getByRole('button', { name: 'Save Changes' })
    fireEvent.change(interval, { target: { value: '0' } })
    fireEvent.change(count, { target: { value: '1.5' } })
    fireEvent.change(delay, { target: { value: '61' } })
    await user.click(listTab)
    expect(interval).not.toBeVisible()
    await user.click(save)
    await waitFor(() =>
      expect(settingsTab).toHaveAttribute('aria-selected', 'true')
    )
    expect(delay).toHaveValue(61)
    for (const field of [interval, count, delay]) {
      expect(field).toHaveAttribute('aria-invalid', 'true')
    }
    expect(patch).not.toHaveBeenCalled()
    fireEvent.change(interval, { target: { value: '1' } })
    fireEvent.change(count, { target: { value: '0' } })
    fireEvent.change(delay, { target: { value: '0' } })
    expect(screen.getByText(/One attempt, no retries/)).toBeVisible()
    await user.click(save)
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/api/option/request_policy', {
        options: {
          GroupHealthIntervalMinutes: '1',
          GroupHealthRetryCount: '0',
          GroupHealthRetryIntervalSeconds: '0',
        },
      })
    )
    await waitFor(() => expect(save).toBeDisabled())
    fireEvent.change(interval, { target: { value: '30' } })
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(interval).toHaveValue(1)
    expect(save).toBeDisabled()
  } finally {
    actions.remove()
  }
})

it('publishes one alias and idle model per group and clears the model when switching groups', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { standard: ['alpha'], premium: ['beta'] } },
  })
  const patch = vi
    .spyOn(api, 'patch')
    .mockResolvedValue({ data: { success: true, data: { options: {} } } })
  const actions = document.createElement('div')
  document.body.appendChild(actions)
  try {
    render(
      <QueryClientProvider client={client}>
        <RouterContextProvider router={router}>
          <SettingsPageProvider actionsContainer={actions}>
            {getPolicySectionContent(
              'group-health',
              defaultRequestPolicySettings
            )}
          </SettingsPageProvider>
        </RouterContextProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole('button', { name: 'Add group' }))
    await user.type(screen.getByLabelText('Public alias'), 'Draft')
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByLabelText('Public alias')).toHaveValue('Draft')
    await user.clear(screen.getByLabelText('Public alias'))
    const group = screen.getByRole('combobox', { name: 'Group' })
    const model = screen.getByRole('combobox', { name: 'Idle check model' })
    await user.click(group)
    await user.click(await screen.findByRole('option', { name: 'standard' }))
    await user.click(model)
    expect(
      screen.queryByRole('option', { name: 'beta' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'alpha' }))
    await user.click(group)
    await user.click(screen.getByRole('option', { name: 'premium' }))
    expect(model).toHaveValue('')
    await user.click(model)
    await user.click(screen.getByRole('option', { name: 'beta' }))
    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    expect(model).not.toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'List' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
    )
    expect(model).toHaveValue('beta')
    expect(
      await screen.findByText('Enter a public alias of up to 80 characters.')
    ).toBeVisible()
    expect(patch).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Public alias'), '  Plus  ')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(patch).toHaveBeenCalledOnce())
    const payload = patch.mock.calls[0]?.[1] as {
      options: Record<string, string>
    }
    expect(JSON.parse(payload.options.GroupHealthMonitors)).toEqual([
      { group: 'premium', name: 'Plus', model: 'beta' },
    ])
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith('/api/option/request_policy', {
        options: { GroupHealthMonitors: '[]' },
      })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Undo' })
      ).not.toBeInTheDocument()
    )
  } finally {
    actions.remove()
  }
})
