import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'

import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { AuthPageIcon } from '../auth-page-icon'

it('uses each configured account icon and falls back locally for invalid keys', () => {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, {
    SignInIcon: 'security',
    SignUpIcon: 'email',
    ForgotPasswordIcon: 'https://example.org/untrusted.svg',
  })
  const view = render(
    <QueryClientProvider client={client}>
      <AuthPageIcon kind='login' />
      <AuthPageIcon kind='register' />
      <AuthPageIcon kind='forgot' />
    </QueryClientProvider>
  )
  const icons = view.container.querySelectorAll('svg')
  expect(icons).toHaveLength(3)
  expect(icons[0]).toHaveClass('lucide-shield-check')
  expect(icons[1]).toHaveClass('lucide-mail')
  expect(icons[2]).toHaveClass('lucide-key-round')
  for (const icon of icons) expect(icon).toHaveAttribute('aria-hidden', 'true')
  expect(view.container.querySelector('img')).toBeNull()
})
