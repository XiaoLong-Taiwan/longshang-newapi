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
import { toast } from 'sonner'
import { expect, it, vi } from 'vitest'

import { CopyButton } from '../copy-button'

it('suggests manual copy on failure without displaying the value, then allows retry', async () => {
  const user = userEvent.setup()
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(undefined)
  const error = vi.spyOn(toast, 'error').mockReturnValue(1)
  const previous = Object.getOwnPropertyDescriptor(document, 'execCommand')
  Object.defineProperty(document, 'execCommand', {
    value: () => false,
    configurable: true,
  })
  try {
    render(<CopyButton value='example-value' />)
    const button = screen.getByRole('button', { name: 'Copy to clipboard' })
    await user.click(button)
    expect(error).toHaveBeenCalledWith(
      'Copy failed. Select the text and copy it manually.'
    )
    expect(button).toHaveAccessibleName('Copy to clipboard')
    await user.click(button)
    expect(write).toHaveBeenCalledWith('example-value')
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible()
    expect(error).toHaveBeenCalledTimes(1)
  } finally {
    if (previous) Object.defineProperty(document, 'execCommand', previous)
    else Reflect.deleteProperty(document, 'execCommand')
  }
})
