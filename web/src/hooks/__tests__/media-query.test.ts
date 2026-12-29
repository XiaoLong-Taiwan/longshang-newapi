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
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useMediaQuery } from '../use-media-query'
import { useIsMobile } from '../use-mobile'

afterEach(() => {
  vi.restoreAllMocks()
})

test('the sidebar and selectors use the same mobile breakpoint from the first render', () => {
  const mobile = '(max-width: 767px)'
  const media = window.matchMedia(mobile)
  Object.assign(media, { matches: true })
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === mobile ? media : original(query)
  )
  const add = vi.spyOn(media, 'addEventListener')
  const { result } = renderHook(() => [useIsMobile(), useMediaQuery(mobile)])
  expect(result.current).toEqual([true, true])
  expect(add).toHaveBeenCalledTimes(1)
})

test('shares one browser listener per breakpoint until its last consumer leaves', () => {
  const mobile = '(max-width: 640px)'
  const motion = '(prefers-reduced-motion: reduce)'
  const media = window.matchMedia(mobile)
  const reduced = window.matchMedia(motion)
  const events = new EventTarget()
  media.addEventListener = events.addEventListener.bind(events)
  media.removeEventListener = events.removeEventListener.bind(events)
  const add = vi.spyOn(media, 'addEventListener')
  const remove = vi.spyOn(media, 'removeEventListener')
  const match = vi
    .spyOn(window, 'matchMedia')
    .mockImplementation((query) => (query === mobile ? media : reduced))
  const first = renderHook(() => useMediaQuery(mobile))
  const second = renderHook((query) => useMediaQuery(query), {
    initialProps: mobile,
  })
  expect(first.result.current).toBe(false)
  expect(second.result.current).toBe(false)
  expect(add).toHaveBeenCalledTimes(1)

  match.mockClear()
  first.rerender()
  act(() => {
    Object.assign(media, { matches: true })
    events.dispatchEvent(new Event('change'))
  })
  expect(first.result.current).toBe(true)
  expect(second.result.current).toBe(true)
  expect(match).not.toHaveBeenCalled()
  expect(add).toHaveBeenCalledTimes(1)

  second.rerender(motion)
  expect(remove).not.toHaveBeenCalled()
  act(() => {
    Object.assign(media, { matches: false })
    events.dispatchEvent(new Event('change'))
  })
  expect(first.result.current).toBe(false)
  expect(second.result.current).toBe(true)
  first.unmount()
  expect(remove).toHaveBeenCalledTimes(1)
  second.unmount()
})
