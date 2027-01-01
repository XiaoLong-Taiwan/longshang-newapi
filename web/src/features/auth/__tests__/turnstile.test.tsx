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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { Turnstile } from '@/components/turnstile'
import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { UserAuthForm } from '../sign-in/components/user-auth-form'

type Challenge = {
  callback: (token: string) => void
  'before-interactive-callback': () => void
  'expired-callback': () => void
  'error-callback': () => void
  'timeout-callback': () => void
}

function installTurnstile() {
  const renderWidget = vi.fn(
    (_host: HTMLElement, _options: Challenge) => 'widget'
  )
  const remove = vi.fn()
  vi.stubGlobal('turnstile', { render: renderWidget, remove })
  return { renderWidget, remove }
}

async function renderPasswordLogin() {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, {
    turnstile_check: true,
    turnstile_site_key: 'test-site',
    github_oauth: true,
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: UserAuthForm }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return screen.findByRole('button', { name: 'Sign in' })
}

afterEach(() => {
  document.querySelector('#cf-turnstile')?.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('delays the loading hint and offers a retry when a narrow widget stalls', () => {
  vi.useFakeTimers()
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(254)
  const { renderWidget } = installTurnstile()
  const onVerify = vi.fn()
  render(
    <Turnstile
      siteKey='test-site'
      appearance='interaction-only'
      onVerify={onVerify}
    />
  )
  const challenge = renderWidget.mock.calls[0][1]
  expect(challenge).toMatchObject({ size: 'compact' })
  expect(screen.queryByRole('status')).toBeNull()
  act(() => {
    vi.advanceTimersByTime(1500)
  })
  expect(screen.getByRole('status', { name: 'Security Check' })).toBeVisible()
  act(() => {
    vi.advanceTimersByTime(18500)
  })
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
  act(() => challenge.callback('late'))
  expect(onVerify).not.toHaveBeenCalled()
})

it('only expands the password verification when interaction is required and collapses it after success', async () => {
  const { renderWidget } = installTurnstile()
  const signIn = await renderPasswordLogin()
  const [host, challenge] = renderWidget.mock.calls[0]
  expect(challenge).toMatchObject({
    sitekey: 'test-site',
    appearance: 'interaction-only',
    size: 'flexible',
  })
  expect(signIn).toBeDisabled()
  expect(host).toAppearBefore(signIn)
  expect(screen.getByRole('button', { name: /GitHub/ })).toBeEnabled()
  expect(
    screen.queryByText('Please complete the security check to continue.')
  ).toBeNull()
  act(() => challenge['before-interactive-callback']())
  expect(
    screen.getByText('Please complete the security check to continue.')
  ).toBeVisible()
  expect(signIn).toBeDisabled()
  act(() => challenge.callback('verified'))
  expect(
    screen.queryByText('Please complete the security check to continue.')
  ).toBeNull()
  expect(signIn).toBeEnabled()
  act(() => challenge['expired-callback']())
  expect(signIn).toBeDisabled()
})

it('requires a new verification after a rejected password login', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: false } })
  const { renderWidget } = installTurnstile()
  const signIn = await renderPasswordLogin()
  await user.click(screen.getByRole('textbox', { name: 'Username or Email' }))
  await user.paste('sample')
  await user.click(screen.getByLabelText('Password', { exact: true }))
  await user.paste('example')
  const first = renderWidget.mock.calls[0][1]
  act(() => first.callback('single-use'))
  await user.click(signIn)
  await waitFor(() => expect(post).toHaveBeenCalledOnce())
  expect(post.mock.calls[0][0]).toBe('/api/user/login?turnstile=single-use')
  act(() => first.callback('late'))
  expect(signIn).toBeDisabled()
  act(() => renderWidget.mock.calls[1][1].callback('fresh'))
  expect(signIn).toBeEnabled()
})

it.each(['error-callback', 'timeout-callback'] as const)(
  'blocks login after %s and ignores callbacks from the replaced widget on retry',
  async (event) => {
    const user = userEvent.setup()
    const post = vi.spyOn(api, 'post')
    const { renderWidget, remove } = installTurnstile()
    const signIn = await renderPasswordLogin()
    const old = renderWidget.mock.calls[0][1]
    act(() => old.callback('old'))
    act(() => old[event]())
    expect(signIn).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Verification failed')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(post).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledWith('widget')
    act(() => old.callback('late'))
    expect(signIn).toBeDisabled()
    act(() => renderWidget.mock.calls[1][1].callback('fresh'))
    expect(signIn).toBeEnabled()
    expect(screen.queryByRole('alert')).toBeNull()
  }
)

it('replaces a failed verification script without losing the entered username', async () => {
  const user = userEvent.setup()
  const signIn = await renderPasswordLogin()
  const username = screen.getByRole('textbox', { name: 'Username or Email' })
  await user.type(username, 'sample')
  const script = document.querySelector('#cf-turnstile')
  expect(script).toBeInTheDocument()
  act(() => {
    script?.dispatchEvent(new Event('error'))
  })
  expect(signIn).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  const next = document.querySelector('#cf-turnstile')
  expect(next).not.toBe(script)
  const { renderWidget } = installTurnstile()
  act(() => {
    next?.dispatchEvent(new Event('load'))
  })
  await waitFor(() => expect(renderWidget).toHaveBeenCalledOnce())
  act(() => renderWidget.mock.calls[0][1].callback('verified'))
  expect(username).toHaveValue('sample')
  expect(signIn).toBeEnabled()
})
