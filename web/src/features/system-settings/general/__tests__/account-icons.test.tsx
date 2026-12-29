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
          Logo: 'https://example.org/logo.png',
          general_setting: { docs_link: '' },
          legal: {},
        }}
      />
    </SettingsPageProvider>
  )
}

it('keeps the site logo editable without exposing or overwriting account page icons', async () => {
  const user = userEvent.setup()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient()
  const savedIcons = {
    SignInIcon: 'security',
    SignUpIcon: 'user',
    ForgotPasswordIcon: 'unknown-legacy-icon',
  }
  client.setQueryData(STATUS_QUERY_KEY, savedIcons)
  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const logo = await screen.findByRole('textbox', { name: 'Logo URL' })
  for (const label of ['Sign-in icon', 'Sign-up icon', 'Password reset icon']) {
    expect(screen.queryByText(label)).not.toBeInTheDocument()
  }
  expect(
    screen.getByRole('textbox', { name: 'Documentation Link' })
  ).toBeVisible()
  fireEvent.change(logo, { target: { value: '' } })
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(logo).toHaveValue('https://example.org/logo.png')
  expect(put).not.toHaveBeenCalled()
  const nextLogo = 'https://example.org/new-logo.png'
  fireEvent.change(logo, { target: { value: nextLogo } })
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'Logo',
    value: nextLogo,
  })
  expect(client.getQueryData(STATUS_QUERY_KEY)).toEqual(savedIcons)
  client.clear()
})
