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
import { expect, it } from 'vitest'

import { Button } from '../button'

it.each([
  'default',
  'xs',
  'sm',
  'lg',
  'icon',
  'icon-xs',
  'icon-sm',
  'icon-lg',
] as const)(
  'keeps %s buttons at the shared theme radius when callers specify another radius',
  (size) => {
    render(
      <Button size={size} className='rounded-full'>
        Continue
      </Button>
    )
    const button = screen.getByRole('button', { name: 'Continue' })
    expect(button).toHaveClass('rounded-md')
    expect(button).not.toHaveClass('rounded-full')
  }
)

it('applies the same radius to link buttons', () => {
  render(<Button render={<a href='/pricing' />}>Pricing</Button>)
  expect(screen.getByRole('button', { name: 'Pricing' })).toHaveClass(
    'rounded-md'
  )
})
