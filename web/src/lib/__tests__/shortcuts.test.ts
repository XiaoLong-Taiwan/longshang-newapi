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
import { expect, test } from 'vitest'

import { allowsGlobalShortcut, shortcutModifier } from '../shortcuts'

test.each(['MacIntel', 'iPhone', 'iPad', 'Win32', 'Linux x86_64'])(
  'uses the keyboard modifier for %s',
  (platform) => {
    expect(shortcutModifier(platform)).toBe(
      ['MacIntel', 'iPhone', 'iPad'].includes(platform) ? '⌘' : 'Ctrl'
    )
  }
)
test.each([
  'input',
  'textarea',
  'select',
  '[contenteditable]',
  '[role=textbox]',
  '[role=dialog]',
])('respects keyboard ownership in %s', (selector) => {
  const el = document.createElement(selector.startsWith('[') ? 'div' : selector)
  if (selector.startsWith('[')) {
    const [k, v] = selector.slice(1, -1).split('=')
    el.setAttribute(k, v ?? 'true')
  }
  const event = new KeyboardEvent('keydown', { ctrlKey: true, key: 'k' })
  Object.defineProperty(event, 'target', { value: el })
  expect(allowsGlobalShortcut(event)).toBe(false)
})
test('skips composing and previously claimed shortcuts', () => {
  expect(
    allowsGlobalShortcut(new KeyboardEvent('keydown', { isComposing: true }))
  ).toBe(false)
  const event = new KeyboardEvent('keydown', { cancelable: true })
  expect(allowsGlobalShortcut(event)).toBe(true)
  event.preventDefault()
  expect(allowsGlobalShortcut(event)).toBe(false)
})
