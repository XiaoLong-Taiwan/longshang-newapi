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

import { Avatar, AvatarFallback, AvatarGroupCount } from '../avatar'

it.each(['default', 'sm', 'lg'] as const)(
  'uses shared theme corners for %s avatars and inherits them in the fallback and border',
  (size) => {
    render(
      <Avatar size={size} className='rounded-full' data-testid='avatar'>
        <AvatarFallback>X</AvatarFallback>
      </Avatar>
    )
    expect(screen.getByTestId('avatar')).toHaveClass(
      'rounded-md',
      'after:rounded-[inherit]'
    )
    expect(screen.getByTestId('avatar')).not.toHaveClass('rounded-full')
    expect(screen.getByText('X')).toHaveClass('rounded-[inherit]')
  }
)

it('uses matching shared theme corners for the avatar group count', () => {
  render(<AvatarGroupCount>+3</AvatarGroupCount>)
  expect(screen.getByText('+3')).toHaveClass('rounded-md')
})
