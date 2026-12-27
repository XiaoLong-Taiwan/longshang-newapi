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
import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, afterAll, expect, it } from 'vitest'

import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { ForgotPassword } from '../forgot-password'
import { ResetPasswordConfirm } from '../reset-password-confirm'
import { SignIn } from '../sign-in'
import { SignUp } from '../sign-up'
import type { SystemStatus } from '../types'

const styles = document.createElement('style')
beforeAll(() => {
  styles.textContent = readFileSync('src/styles/auth-controls.css', 'utf8')
  document.head.append(styles)
})
afterAll(() => styles.remove())

const pages = {
  'sign-in': SignIn,
  'sign-up': SignUp,
  'forgot-password': ForgotPassword,
  reset: () => <ResetPasswordConfirm />,
}

async function renderPage(path: keyof typeof pages, status: SystemStatus = {}) {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, {
    email_verification: true,
    passkey_login: true,
    google_oauth: true,
    github_oauth: true,
    ...status,
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '(auth)' })
  const page = createRoute({
    getParentRoute: () => auth,
    path,
    component: pages[path],
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([page])]),
    history: createMemoryHistory({ initialEntries: [`/${path}`] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return within(await screen.findByRole('region', { name: 'Account access' }))
}

it.each([
  { path: 'sign-in', title: 'Sign in' },
  { path: 'sign-up', title: 'Sign up' },
  { path: 'forgot-password', title: 'Forgot password' },
  { path: 'reset', title: 'Reset password' },
] as const)(
  'places a decorative icon next to the wrapping $title heading',
  async ({ path, title }) => {
    const panel = await renderPage(path)
    const heading = panel.getByRole('heading', { name: title, level: 2 })
    const label = within(heading).getByText(title)
    expect(heading).toHaveClass('flex', 'items-center')
    expect(heading.querySelector('svg[aria-hidden="true"]')).toAppearBefore(
      label
    )
    expect(label).toHaveClass('min-w-0', 'wrap-anywhere')
  }
)

it('hides the reset page URL when loading the logo and keeps incomplete requests disabled', async () => {
  const { loading, setLoading } = useSystemConfigStore.getState()
  setLoading(false)
  try {
    const panel = await renderPage('reset')
    expect(screen.getByRole('img', { name: 'Logo' })).toHaveAttribute(
      'referrerpolicy',
      'no-referrer'
    )
    expect(
      panel.getByRole('button', { name: 'auth.resetPasswordConfirm.confirm' })
    ).toBeDisabled()
  } finally {
    setLoading(loading)
  }
})

it('leads with keyboard-accessible credentials before passkeys and social sign-in', async () => {
  const user = userEvent.setup()
  const panel = await renderPage('sign-in')
  const username = panel.getByRole('textbox', { name: 'Username or Email' })
  const password = panel.getByLabelText('Password', { exact: true })
  const submit = panel.getByRole('button', { name: 'Sign in' })
  const passkey = panel.getByRole('button', { name: 'Sign in with Passkey' })
  const provider = panel.getByRole('button', { name: /GitHub/ })

  expect(username).toHaveAttribute('autocomplete', 'username')
  await user.click(username)
  await user.tab()
  expect(password).toHaveFocus()
  expect(password).toHaveAttribute('type', 'password')
  expect(password).toHaveAttribute('autocomplete', 'current-password')
  await user.paste('Example only')
  expect(password).toHaveValue('Example only')
  expect(password).toAppearBefore(submit)
  expect(submit).toAppearBefore(passkey)
  expect(passkey).toAppearBefore(panel.getByText('Or continue with'))
  expect(panel.getByText('Or continue with')).toAppearBefore(provider)
  expect(provider).toHaveAttribute('type', 'button')
})

it('keeps email verification and password creation above social registration', async () => {
  const panel = await renderPage('sign-up')
  const submit = panel.getByRole('button', { name: 'Create account' })
  const email = panel.getByRole('textbox', { name: /Email/ })
  expect(email).toHaveAttribute('autocomplete', 'email')
  expect(email).toAppearBefore(submit)
  expect(panel.getByLabelText('Confirm password')).toAppearBefore(submit)
  expect(submit).toAppearBefore(panel.getByRole('button', { name: /GitHub/ }))
})

it.each(['sign-in', 'sign-up'] as const)(
  'keeps consent before the only enabled social method on $0 without an orphan divider',
  async (path) => {
    const user = userEvent.setup()
    const panel = await renderPage(path, {
      password_login_enabled: false,
      password_register_enabled: false,
      passkey_login: false,
      google_oauth: false,
      user_agreement_enabled: true,
    })
    const consent = panel.getByRole('checkbox')
    const provider = panel.getByRole('button', { name: /GitHub/ })
    expect(panel.queryByLabelText('Password')).toBeNull()
    expect(panel.queryByText('Or continue with')).toBeNull()
    expect(consent).toAppearBefore(provider)
    expect(provider).toBeDisabled()
    await user.click(consent)
    expect(provider).toBeEnabled()
    await user.click(consent)
    expect(provider).toBeDisabled()
  }
)

it.each([
  { page: 'sign-in', action: 'Sign in' },
  { page: 'sign-up', action: 'Create account' },
  { page: 'forgot-password', action: 'Send reset email' },
] as const)(
  'keeps $action controls full width with matching height and corners',
  async ({ page, action }) => {
    const panel = await renderPage(page)
    const controls = [
      ...panel.getAllByRole('textbox'),
      panel.getByRole('button', { name: action }),
    ]
    if (page !== 'forgot-password') {
      controls.push(
        panel.getByLabelText('Password', { exact: true }),
        panel.getByRole('button', { name: /Continue with Google/ }),
        panel.getByRole('button', { name: /Continue with GitHub/ })
      )
    }
    if (page === 'sign-in') {
      controls.push(panel.getByRole('button', { name: 'Sign in with Passkey' }))
    }
    if (page === 'sign-up') {
      controls.push(
        panel.getByLabelText('Confirm password', { exact: true }),
        panel.getByRole('button', { name: 'Send code' })
      )
    }
    for (const control of controls) {
      const style = getComputedStyle(control)
      expect(style.width).toBe('100%')
      expect(style.height).toBe('50px')
      expect(style.borderRadius).toBe('var(--radius-md)')
    }
  }
)

it('stacks verification input and send action in full-width rows while sending is disabled', async () => {
  const panel = await renderPage('sign-up')
  const code = panel.getByRole('textbox', { name: 'Verification code' })
  const send = panel.getByRole('button', { name: 'Send code' })
  expect(send).toBeDisabled()
  expect(code.parentElement).toBe(send.parentElement)
  const group = code.parentElement
  if (!group) throw new Error('Verification controls must share a group')
  expect(getComputedStyle(group).display).toBe('grid')
  expect(getComputedStyle(send).width).toBe('100%')
})

it('keeps a compact password visibility action inside the full-width field after toggling', async () => {
  const user = userEvent.setup()
  const panel = await renderPage('sign-in')
  const password = panel.getByLabelText('Password', { exact: true })
  const toggle = panel.getByRole('button', { name: 'Show password' })
  expect(getComputedStyle(toggle).width).toBe('44px')
  expect(getComputedStyle(toggle).height).toBe('44px')
  await user.click(toggle)
  expect(password).toHaveAttribute('type', 'text')
  expect(getComputedStyle(password).height).toBe('50px')
  expect(getComputedStyle(password).paddingInlineEnd).toBe('56px')
  expect(panel.getByRole('button', { name: 'Hide password' })).toBeVisible()
})
