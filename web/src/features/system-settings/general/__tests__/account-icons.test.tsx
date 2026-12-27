import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { SystemInfoSection } from '../system-info-section'

function Fixture() {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <SystemInfoSection
        defaultValues={{
          SystemName: 'Example',
          TaskPublicAddress: '',
          SignInIcon: 'login',
          SignUpIcon: 'user',
          ForgotPasswordIcon: 'unknown-legacy-icon',
          general_setting: { docs_link: '' },
          legal: {},
        }}
      />
    </SettingsPageProvider>
  )
}

it('previews, resets and saves only the chosen account page icon and refreshes public settings', async () => {
  const user = userEvent.setup()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, { SignInIcon: 'login' })
  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const field = await screen.findByRole('combobox', { name: 'Sign-in icon' })
  expect(field).toHaveValue('Sign in')
  expect(screen.getByRole('combobox', { name: 'Sign-up icon' })).toHaveValue(
    'User'
  )
  expect(
    screen.getByRole('combobox', { name: 'Password reset icon' })
  ).toHaveValue('Key')
  await user.click(field)
  await user.click(await screen.findByRole('option', { name: 'Email' }))
  expect(field).toHaveValue('Email')
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(field).toHaveValue('Sign in')
  expect(put).not.toHaveBeenCalled()
  await user.click(field)
  await user.click(await screen.findByRole('option', { name: 'Security' }))
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'SignInIcon',
    value: 'security',
  })
  await waitFor(() =>
    expect(client.getQueryState(STATUS_QUERY_KEY)?.isInvalidated).toBe(true)
  )
})
