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
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { runChannelTestQueue } from '../channel-test-queue'

const models = ['slow', 'a', 'b', 'c', 'd', 'e', 'f']

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

test('a fast slot can take another model after cooling while a slow request is pending', async () => {
  const started: string[] = []
  let release: () => void = () => undefined
  const slow = new Promise<void>((resolve) => {
    release = resolve
  })
  const queue = runChannelTestQueue(
    models,
    new AbortController().signal,
    async (model) => {
      started.push(model)
      if (model === 'slow') await slow
      return {}
    }
  )

  await vi.advanceTimersByTimeAsync(99)
  expect(started).toEqual(models.slice(0, 5))
  await vi.advanceTimersByTimeAsync(1)
  expect(started).toEqual(models)
  release()
  await queue
})

test('a 429 pauses all slots for Retry-After and never repeats a billed test', async () => {
  const started: string[] = []
  const queue = runChannelTestQueue(
    models,
    new AbortController().signal,
    async (model) => {
      started.push(model)
      return model === 'd'
        ? { errorCode: 'rate_limit_exceeded', retryAfter: '2' }
        : {}
    }
  )

  await vi.advanceTimersByTimeAsync(1999)
  expect(started).toEqual(models.slice(0, 5))
  await vi.advanceTimersByTimeAsync(1)
  await queue
  expect(started).toEqual(models)
})

test('stopping during a cooldown cancels pending starts and finishes without waiting for the timer', async () => {
  const started: string[] = []
  const batch = new AbortController()
  const queue = runChannelTestQueue(models, batch.signal, async (model) => {
    started.push(model)
    return { errorCode: '429', retryAfter: '60' }
  })
  await vi.advanceTimersByTimeAsync(1)
  batch.abort()
  await queue
  expect(started).toEqual(models.slice(0, 5))
  expect(vi.getTimerCount()).toBe(0)
})
