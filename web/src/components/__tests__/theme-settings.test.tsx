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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { ConfigDrawer } from '@/components/config-drawer'
import { SidebarProvider } from '@/components/ui/sidebar'
import { DirectionProvider } from '@/context/direction-provider'
import { LayoutProvider } from '@/context/layout-provider'
import { ThemeCustomizationProvider } from '@/context/theme-customization-provider'
import { ThemeProvider } from '@/context/theme-provider'

beforeEach(() => localStorage.clear())
afterEach(() => {
  localStorage.clear()
  document.body.removeAttribute('data-theme-preset')
  document.body.removeAttribute('data-theme-font')
})

test('offers three neutral presets and supports selecting them with the keyboard', async () => {
  const user = userEvent.setup()
  render(
    <ThemeProvider>
      <ThemeCustomizationProvider>
        <DirectionProvider>
          <LayoutProvider>
            <SidebarProvider>
              <ConfigDrawer />
            </SidebarProvider>
          </LayoutProvider>
        </DirectionProvider>
      </ThemeCustomizationProvider>
    </ThemeProvider>
  )

  await user.click(screen.getByRole('button', { name: 'Open theme settings' }))
  const group = screen.getByRole('radiogroup', { name: 'Select color preset' })
  const choices = within(group).getAllByRole('radio')
  expect(choices).toHaveLength(3)
  expect(choices[0]).toHaveAttribute('aria-checked', 'true')

  await user.click(
    within(group).getByRole('radio', { name: 'preset.graphite' })
  )
  expect(document.body).toHaveAttribute('data-theme-preset', 'graphite')
  expect(localStorage.getItem('newapi:theme:v1:preset')).toBe('graphite')
  await user.keyboard('{ArrowRight}')
  expect(
    within(group).getByRole('radio', { name: 'preset.simple-large' })
  ).toHaveAttribute('aria-checked', 'true')
  expect(document.body).toHaveAttribute('data-theme-preset', 'simple-large')
})
