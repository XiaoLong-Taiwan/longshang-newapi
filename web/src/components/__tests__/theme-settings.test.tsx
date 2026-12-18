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
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { ConfigDrawer } from '@/components/config-drawer'
import { ThemeProvider } from '@/context/theme-provider'
import { THEME_STORAGE_KEYS } from '@/lib/theme-storage'

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  localStorage.clear()
  document.documentElement.classList.remove('light', 'dark')
})

test('offers only light, dark, and system modes and remembers the selection', async () => {
  const user = userEvent.setup()
  const { unmount } = render(
    <ThemeProvider>
      <ConfigDrawer />
    </ThemeProvider>
  )

  await user.click(screen.getByRole('button', { name: 'Toggle theme' }))
  expect(screen.getAllByRole('menuitemradio')).toHaveLength(3)
  expect(screen.getByRole('menuitemradio', { name: 'Light' })).toBeVisible()
  expect(screen.getByRole('menuitemradio', { name: 'Dark' })).toBeVisible()
  expect(screen.getByRole('menuitemradio', { name: 'System' })).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('radiogroup', { name: 'Select color preset' })
  ).not.toBeInTheDocument()

  for (const [label, value] of [
    ['Dark', 'dark'],
    ['Light', 'light'],
    ['System', 'system'],
  ]) {
    if (!screen.queryByRole('menuitemradio', { name: label })) {
      await user.click(screen.getByRole('button', { name: 'Toggle theme' }))
    }
    await user.click(screen.getByRole('menuitemradio', { name: label }))
    expect(localStorage.getItem(THEME_STORAGE_KEYS.mode)).toBe(value)
    if (value !== 'system') {
      expect(document.documentElement).toHaveClass(value)
    }
  }

  unmount()
  render(
    <ThemeProvider>
      <ConfigDrawer />
    </ThemeProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Toggle theme' }))
  expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute(
    'aria-checked', 'true'
  )
})

test('opens the mode menu from the keyboard and restores focus on Escape', async () => {
  const user = userEvent.setup()
  render(
    <ThemeProvider>
      <ConfigDrawer />
    </ThemeProvider>
  )
  const trigger = screen.getByRole('button', { name: 'Toggle theme' })
  trigger.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('menu')).toBeVisible()
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
})
