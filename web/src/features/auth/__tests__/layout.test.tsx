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
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, afterAll, expect, it } from 'vitest'

import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { AuthLayout } from '../auth-layout'
import { TelegramLoginDialog } from '../components/telegram-login-dialog'
import { ForgotPassword } from '../forgot-password'
import { UserAuthForm } from '../sign-in/components/user-auth-form'
import { SignUp } from '../sign-up'

const styles = document.createElement('style')
beforeAll(() => {
  styles.textContent = readFileSync('src/styles/auth-controls.css', 'utf8')
  document.head.append(styles)
})
afterAll(() => styles.remove())

function LoginPage() {
  return (
    <AuthLayout>
      <UserAuthForm />
    </AuthLayout>
  )
}

async function renderPage(page: typeof SignUp) {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, {
    email_verification: true,
    passkey_login: true,
    google_oauth: true,
    github_oauth: true,
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: page }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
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
  { page: LoginPage, action: 'Sign in' },
  { page: SignUp, action: 'Create account' },
  { page: ForgotPassword, action: 'Send reset email' },
])(
  'keeps $action controls full width with matching height and corners',
  async ({ page, action }) => {
    const panel = await renderPage(page)
    const controls = [
      ...panel.getAllByRole('textbox'),
      panel.getByRole('button', { name: action }),
    ]
    if (page !== ForgotPassword) {
      controls.push(
        panel.getByLabelText('Password', { exact: true }),
        panel.getByRole('button', { name: /Continue with Google/ }),
        panel.getByRole('button', { name: /Continue with GitHub/ })
      )
    }
    if (page === LoginPage) {
      controls.push(panel.getByRole('button', { name: 'Sign in with Passkey' }))
    }
    if (page === SignUp) {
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
  const panel = await renderPage(SignUp)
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
  const panel = await renderPage(LoginPage)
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

it('uses the shared corner radius when refreshing a mounted Telegram sign-in widget', async () => {
  const widget = (botName: string) => (
    <TelegramLoginDialog
      open
      botName={botName}
      pending={false}
      onOpenChange={() => undefined}
      onAuthorization={() => undefined}
    />
  )
  const { rerender } = render(widget('example_bot'))
  const dialog = await screen.findByRole('dialog')
  rerender(widget('updated_bot'))
  await waitFor(() =>
    expect(dialog.querySelector('script[data-telegram-login]')).toHaveAttribute(
      'data-radius',
      '4'
    )
  )
})
