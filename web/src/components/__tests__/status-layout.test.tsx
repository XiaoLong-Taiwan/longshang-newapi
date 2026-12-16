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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'

describe('shared status presentation', () => {
  it('keeps a long empty description and its action within a shrinking content area', async () => {
    const create = vi.fn()
    render(
      <EmptyState
        bordered
        title='No API Keys Found'
        description={'Long model name '.repeat(30)}
        action={<Button onClick={create}>Create key</Button>}
      />
    )
    expect(
      screen.getByText('No API Keys Found').closest('[data-slot=empty]')
    ).toHaveClass('min-w-0', 'border')
    expect(
      screen.getByText(/Long model name/).closest('[data-slot=empty-header]')
    ).toHaveClass('min-w-0', 'break-words')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    expect(create).toHaveBeenCalledOnce()
  })

  it('keeps retry keyboard accessible inside the error panel', async () => {
    const retry = vi.fn()
    render(<ErrorState description='Unable to load data' onRetry={retry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to load data')
    const button = screen.getByRole('button', { name: 'Retry' })
    await userEvent.tab()
    expect(button).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(retry).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'announces loading with inline=%s and respects reduced motion',
    (inline) => {
      render(<LoadingState inline={inline} message='Loading API keys' />)
      const status = screen.getByRole('status')
      expect(status).toHaveAccessibleName('Loading API keys')
      if (inline) expect(status).toHaveAccessibleName('Loading API keys')
      else expect(status).toHaveTextContent('Loading API keys')
      expect(status.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
      expect(status.querySelector('svg')).toHaveClass(
        'motion-reduce:animate-none'
      )
    }
  )

  it('provides an accessible default for an inline spinner without visible text', () => {
    render(<LoadingState inline />)
    expect(screen.getByRole('status')).toHaveAccessibleName('Loading...')
  })
})
