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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { FAQSection } from '../faq-section'

it('keeps the empty prompt visible and the FAQ save action in the settings header', () => {
  const host = document.createElement('div')
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPageProvider actionsContainer={host}>
        <FAQSection enabled data='[]' />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  expect(screen.getByText(/No FAQ entries yet/)).toBeVisible()
  expect(screen.queryByRole('table')).toBeNull()
  expect(
    within(host).getByRole('button', { name: 'Save Settings' })
  ).toBeDisabled()
  expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull()
})

it('keeps the FAQ header and row checkboxes square when selecting and clearing entries', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPageProvider actionsContainer={document.createElement('div')}>
        <FAQSection
          enabled
          data='[{"question":"Where is the guide?","answer":"See Docs."}]'
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )

  const table = within(screen.getByRole('table'))
  const all = table.getByRole('checkbox', { name: 'Select all' })
  const row = table.getByRole('checkbox', { name: 'Where is the guide?' })
  expect(all).toHaveClass('size-[24px]', 'rounded-md')
  expect(row).toHaveClass('size-[24px]', 'rounded-md')
  await user.click(all)
  expect(row).toBeChecked()
  expect(row).toHaveClass('size-[24px]', 'rounded-md')
  await user.click(row)
  expect(all).not.toBeChecked()
})
