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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import type { GroupCategory } from '@/features/pricing/lib/group-categories'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ModelSquareFiltersDialog } from '../components/dialogs/model-square-filters-dialog'
import { ModelsPrimaryButtons } from '../components/models-primary-buttons'
import { ModelsProvider } from '../components/models-provider'

const key = 'model_square_setting.group_categories'

function renderEditor(categories: GroupCategory[] = [], failLoad = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['pricing'], {})
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: [
        { key, value: JSON.stringify(categories) },
        { key: 'GroupRatio', value: '{"GPT-vip":1,"entry":0.01,"auto":1}' },
        { key: 'UserUsableGroups', value: '{"guest":"Guest","all":"All"}' },
        {
          key: 'group_ratio_setting.group_special_usable_group',
          value: '{"vip":{"+:extra":"Extra","-:retired":"Hidden"}}',
        },
      ],
    },
  })
  if (failLoad) get.mockResolvedValueOnce({ data: { success: false } })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <ModelSquareFiltersDialog onClose={onClose} />
    </QueryClientProvider>
  )
  return { put, onClose, client }
}

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(null)
})

it.each([ROLE.ADMIN, ROLE.SUPER_ADMIN])(
  'limits provider filter settings to the root role for role %i',
  async (role) => {
    const user = userEvent.setup()
    useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role })
    render(
      <ModelsProvider>
        <ModelsPrimaryButtons />
      </ModelsProvider>
    )
    await user.click(screen.getByRole('button', { name: 'Tools' }))
    const menu = await screen.findByRole('menu')
    const action = within(menu).queryByRole('menuitem', {
      name: 'Provider filters',
    })
    if (role === ROLE.SUPER_ADMIN) expect(action).toBeVisible()
    else expect(action).toBeNull()
  }
)

it('blocks saving until retry loads the saved settings', async () => {
  const user = userEvent.setup()
  const { put } = renderEditor([{ name: 'Labs', icon: '', groups: [] }], true)
  expect(screen.getByRole('status', { name: 'Loading...' })).toBeVisible()
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  await user.click(retry)
  expect(await screen.findByRole('group', { name: 'Labs' })).toBeVisible()
  expect(put).not.toHaveBeenCalled()
})

it('suggests colored categories before the first save and keeps a group in only one category', async () => {
  const user = userEvent.setup()
  const { put } = renderEditor()
  const gpt = await screen.findByRole('group', { name: 'GPT / Codex' })
  expect(gpt).toHaveClass(
    'grid',
    'min-w-0',
    'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]'
  )
  expect(within(gpt).getByText('GPT-vip')).toBeVisible()
  const gemini = within(screen.getByRole('group', { name: 'Gemini' }))
  expect(gemini.getByRole('combobox', { name: 'Icon' })).toHaveValue(
    'Gemini.Color'
  )
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  await user.click(gemini.getByRole('combobox', { name: 'Select groups' }))
  expect(await screen.findByRole('option', { name: 'extra' })).toBeVisible()
  for (const name of ['GPT-vip', 'auto', 'all', 'retired', '-:retired']) {
    expect(screen.queryByRole('option', { name })).toBeNull()
  }
  await user.click(screen.getByRole('option', { name: 'entry' }))
  await user.keyboard('{Escape}')
  expect(gemini.getByText('entry')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(put).not.toHaveBeenCalled()
})

it('saves a custom category, icon and ordered groups without changing prices or losing retired assignments', async () => {
  const user = userEvent.setup()
  const saved = { name: 'Legacy', icon: '', groups: ['old'] }
  const { put, onClose, client } = renderEditor([saved])
  await user.click(await screen.findByRole('button', { name: 'Add category' }))
  const row = within(screen.getByRole('group', { name: 'Category' }))
  await user.type(row.getByRole('textbox', { name: 'Category name' }), ' Labs ')
  await user.type(row.getByRole('combobox', { name: 'Icon' }), 'Qwen.Color')
  await user.click(await screen.findByRole('option', { name: 'Qwen.Color' }))
  await user.click(row.getByRole('combobox', { name: 'Select groups' }))
  await user.click(await screen.findByRole('option', { name: 'guest' }))
  await user.click(screen.getByRole('option', { name: 'extra' }))
  await user.keyboard('{Escape}')
  row.getByRole('button', { name: 'Move Labs up' }).focus()
  await user.keyboard('{Enter}')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledExactlyOnceWith('/api/option/', {
    key,
    value: JSON.stringify([
      { name: 'Labs', icon: 'Qwen.Color', groups: ['guest', 'extra'] },
      saved,
    ]),
  })
  expect(client.getQueryState(['pricing'])?.isInvalidated).toBe(true)
})

it('blocks duplicate names and keeps the corrected draft when the server rejects it', async () => {
  const user = userEvent.setup()
  const error = vi.spyOn(toast, 'error')
  const { put, onClose } = renderEditor([
    { name: 'Labs', icon: '', groups: [] },
  ])
  put.mockResolvedValueOnce({
    data: { success: false, message: 'Invalid model square group categories' },
  })
  await user.click(await screen.findByRole('button', { name: 'Add category' }))
  const name = screen.getAllByRole('textbox', { name: 'Category name' })[1]
  await user.type(name, ' labs ')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByText('Category names must be unique.')
  ).toBeVisible()
  expect(name).toHaveAttribute('aria-invalid', 'true')
  expect(put).not.toHaveBeenCalled()

  await user.clear(name)
  await user.type(name, 'New')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith('Invalid model square group categories')
  )
  expect(onClose).not.toHaveBeenCalled()
  expect(name).toHaveValue('New')
})

it('restores automatic assignment when the last category is removed and saved', async () => {
  const user = userEvent.setup()
  const { put } = renderEditor([{ name: 'Labs', icon: '', groups: ['entry'] }])
  await user.click(await screen.findByRole('button', { name: 'Remove Labs' }))
  expect(
    screen.getByText(
      'With no categories, groups are matched automatically by name.'
    )
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', { key, value: '[]' })
  )
})
