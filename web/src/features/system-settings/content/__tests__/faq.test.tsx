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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, onTestFinished, vi } from 'vitest'

import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { FAQSection } from '../faq-section'

function renderFAQ(data = '[]') {
  const client = new QueryClient()
  onTestFinished(() => client.clear())
  client.setQueryData(STATUS_QUERY_KEY, { faq_enabled: true })
  const host = document.createElement('div')
  const view = render(<FAQSection enabled data={data} />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <SettingsPageProvider actionsContainer={host}>
          {children}
        </SettingsPageProvider>
      </QueryClientProvider>
    ),
  })
  return { client, host, rerender: view.rerender }
}

it('shows the add action and disabled delete count without a separate save action', () => {
  const { host } = renderFAQ()
  expect(screen.getByText(/No FAQ entries yet/)).toBeVisible()
  expect(screen.queryByRole('table')).toBeNull()
  expect(
    within(host).queryByRole('button', { name: 'Save Settings' })
  ).toBeNull()
  expect(screen.getByRole('button', { name: 'Add FAQ' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Delete (0)' })).toBeDisabled()
})

it('keeps the FAQ header and row checkboxes square when selecting and clearing entries', async () => {
  const user = userEvent.setup()
  renderFAQ('[{"question":"Where is the guide?","answer":"See Docs."}]')

  const table = within(screen.getByRole('table'))
  const all = table.getByRole('checkbox', { name: 'Select all' })
  const row = table.getByRole('checkbox', { name: 'Where is the guide?' })
  expect(all).toHaveClass('size-[24px]', 'rounded-md')
  expect(row).toHaveClass('size-[24px]', 'rounded-md')
  await user.click(all)
  expect(row).toBeChecked()
  expect(screen.getByRole('button', { name: 'Delete (1)' })).toBeEnabled()
  expect(row).toHaveClass('size-[24px]', 'rounded-md')
  await user.click(row)
  expect(all).not.toBeChecked()
  expect(screen.getByRole('button', { name: 'Delete (0)' })).toBeDisabled()
})

it('retains a rejected FAQ for retry and immediately saves additions and edits', async () => {
  const user = userEvent.setup()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({ data: { success: false, message: 'Save failed' } })
    .mockResolvedValue({ data: { success: true } })
  const { client, rerender } = renderFAQ()
  await user.click(screen.getByRole('button', { name: 'Add FAQ' }))
  const dialog = within(await screen.findByRole('dialog'))
  const question = dialog.getByRole('textbox', { name: 'Question' })
  const answer = dialog.getByRole('textbox', { name: 'Answer' })
  fireEvent.change(question, { target: { value: 'Where?' } })
  fireEvent.change(answer, { target: { value: 'See **Docs**.<br>Next' } })
  const add = dialog.getByRole('button', { name: 'Add' })
  await user.click(add)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  expect(question).toHaveValue('Where?')
  expect(answer).toHaveValue('See **Docs**.<br>Next')
  expect(client.getQueryState(STATUS_QUERY_KEY)?.isInvalidated).toBe(false)

  await user.click(add)
  expect(await screen.findByText('Where?')).toBeVisible()
  expect(put).toHaveBeenLastCalledWith('/api/option/', {
    key: 'console_setting.faq',
    value: JSON.stringify([
      { id: 1, question: 'Where?', answer: 'See **Docs**.<br>Next' },
    ]),
  })
  expect(client.getQueryState(STATUS_QUERY_KEY)?.isInvalidated).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const edit = within(await screen.findByRole('dialog', { name: 'Edit FAQ' }))
  fireEvent.change(edit.getByRole('textbox', { name: 'Answer' }), {
    target: { value: 'Updated' },
  })
  await user.click(edit.getByRole('button', { name: 'Update' }))
  expect(await screen.findByText('Updated')).toBeVisible()
  expect(put).toHaveBeenLastCalledWith('/api/option/', {
    key: 'console_setting.faq',
    value: JSON.stringify([{ id: 1, question: 'Where?', answer: 'Updated' }]),
  })
  rerender(
    <FAQSection
      enabled
      data='[{"id":1,"question":"Where?","answer":"Refreshed"}]'
    />
  )
  expect(screen.getByText('Refreshed')).toBeVisible()
})

it('only deletes the confirmed row when a legacy entry has no id and another row is selected', async () => {
  const user = userEvent.setup()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const keep = { id: 2, question: 'Keep?', answer: 'Yes' }
  renderFAQ(JSON.stringify([keep, { question: 'Remove?', answer: 'Yes' }]))
  const selected = screen.getByRole('checkbox', { name: 'Keep?' })
  await user.click(selected)
  const row = within(screen.getByRole('row', { name: /Remove\?/ }))
  await user.click(row.getByRole('button', { name: 'Open menu' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  const confirm = within(await screen.findByRole('alertdialog'))
  expect(put).not.toHaveBeenCalled()
  await user.click(confirm.getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.queryByText('Remove?')).toBeNull())
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'console_setting.faq',
    value: JSON.stringify([keep]),
  })
  expect(selected).toBeChecked()
  expect(screen.getByRole('button', { name: 'Delete (1)' })).toBeEnabled()
})

it('keeps batch deletion cancellable and retryable until the server accepts it', async () => {
  const user = userEvent.setup()
  let rejectSave!: () => void
  const put = vi
    .spyOn(api, 'put')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          rejectSave = () =>
            resolve({ data: { success: false, message: 'Save failed' } })
        })
    )
    .mockResolvedValue({ data: { success: true } })
  renderFAQ('[{"question":"A","answer":"a"},{"question":"B","answer":"b"}]')
  await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
  const remove = screen.getByRole('button', { name: 'Delete (2)' })
  await user.click(remove)
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Cancel',
    })
  )
  expect(put).not.toHaveBeenCalled()
  await user.click(remove)
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('2 FAQ entries will be removed')
  const confirm = within(dialog).getByRole('button', { name: 'Delete' })
  await user.click(confirm)
  await waitFor(() => expect(confirm).toBeDisabled())
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'console_setting.faq',
    value: '[]',
  })
  rejectSave()
  await waitFor(() => expect(confirm).toBeEnabled())
  expect(dialog).toBeVisible()
  expect(remove).toHaveTextContent('Delete (2)')
  await user.click(confirm)
  expect(await screen.findByText(/No FAQ entries yet/)).toBeVisible()
  expect(put).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('button', { name: 'Delete (0)' })).toBeDisabled()
})

it('updates the FAQ switch and refreshes dashboard status after saving', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const { client } = renderFAQ()
  const toggle = screen.getByRole('switch')
  await userEvent.click(toggle)
  await waitFor(() => expect(toggle).not.toBeChecked())
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'console_setting.faq_enabled',
    value: false,
  })
  expect(client.getQueryState(STATUS_QUERY_KEY)?.isInvalidated).toBe(true)
})
