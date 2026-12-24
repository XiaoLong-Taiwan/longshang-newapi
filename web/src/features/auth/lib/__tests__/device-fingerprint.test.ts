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
import { afterEach, expect, it, vi } from 'vitest'

import { getDeviceFingerprint } from '../device-fingerprint'

afterEach(() => vi.restoreAllMocks())

it('keeps the fingerprint stable for unchanged browser characteristics', async () => {
  const first = await getDeviceFingerprint()
  expect(first).toMatch(/^[a-f0-9]{64}$/)
  expect(await getDeviceFingerprint()).toBe(first)
})

it('changes the fingerprint when the browser device characteristics change', async () => {
  const first = await getDeviceFingerprint()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Different browser device'
  )
  expect(await getDeviceFingerprint()).not.toBe(first)
})
