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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useForm } from 'react-hook-form'
import { expect, it, vi, onTestFinished } from 'vitest'

import { Form } from '@/components/ui/form'
import { api } from '@/lib/api'

import { SetupWizard } from '../../setup-wizard'
import type { SetupFormValues } from '../../types'
import { AdminStep } from '../admin-step'

function AdminStepFixture() {
  const form = useForm<SetupFormValues>({
    defaultValues: {
      username: '',
      password: '',
      confirmPassword: '',
      usageMode: 'external',
    },
  })

  return (
    <Form {...form}>
      <AdminStep form={form} />
    </Form>
  )
}

it('a mismatched administrator password confirmation is announced on the confirmation field', async () => {
  const user = userEvent.setup()
  render(<AdminStepFixture />)

  await user.type(screen.getByLabelText('Password'), 'Forest7!Lake')
  await user.type(screen.getByLabelText('Confirm password'), 'Forest7!Lakes')

  expect(screen.getByLabelText('Confirm password')).toHaveAccessibleDescription(
    expect.stringContaining('Passwords do not match')
  )
})

it('keeps the four steps discoverable and blocks invalid or duplicate setup submissions', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { status: false, root_init: false, database_type: 'sqlite' },
    },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  const router = createRouter({
    routeTree: createRootRoute({ component: SetupWizard }),
    history: createMemoryHistory({ initialEntries: ['/setup'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const steps = await screen.findByRole('button', { name: /Step 1 of 4/ })
  expect(steps).toHaveAttribute('aria-expanded', 'false')
  await user.click(steps)
  expect(steps).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getAllByRole('listitem')).toHaveLength(4)
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  expect(screen.getByRole('button', { name: /Step 2 of 4/ })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  await user.click(screen.getByRole('button', { name: 'Next' }))
  const username = screen.getByRole('textbox', {
    name: 'Administrator username',
  })
  expect(username).toHaveFocus()
  expect(post).not.toHaveBeenCalled()
  await user.type(username, 'admin')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  const password = screen.getByLabelText('Password')
  expect(password).toHaveFocus()
  await user.paste('Example only 123')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByLabelText('Confirm password')).toHaveFocus()
  await user.paste('Example only 123')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByLabelText('Password')).toHaveValue('Example only 123')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByText('Ready to initialize')).toBeVisible()
  expect(screen.queryByText('Example only 123')).toBeNull()
  expect(post).not.toHaveBeenCalled()
  const submit = screen.getByRole('button', { name: 'Initialize system' })
  await user.dblClick(submit)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(submit).toBeDisabled()
})
