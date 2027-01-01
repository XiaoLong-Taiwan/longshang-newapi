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

const CONCURRENCY = 5
const SLOT_COOLDOWN_MS = 100

type ChannelTestOutcome = {
  errorCode?: string
  retryAfter?: string
}

function rateLimitDelay(header?: string): number {
  if (!header) return 1000
  const seconds = Number(header)
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(header) - Date.now()
  return Number.isFinite(delay) && delay >= 0 ? delay : 1000
}

function waitForSlot(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(done, Math.min(ms, 2_147_483_647))
    function done() {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

// Each slot cools down independently. A rate limit pauses every slot without
// replaying a model test that might already have incurred upstream charges.
export async function runChannelTestQueue(
  models: string[],
  signal: AbortSignal,
  run: (model: string) => Promise<ChannelTestOutcome>
): Promise<void> {
  let next = 0
  let blockedUntil = 0
  async function runSlot() {
    let availableAt = 0
    while (!signal.aborted && next < models.length) {
      // Reserve before waiting so unused slots never keep the batch alive.
      const model = models[next++]
      for (;;) {
        const delay = Math.max(availableAt, blockedUntil) - performance.now()
        if (delay <= 0) break
        await waitForSlot(delay, signal)
        if (signal.aborted) return
      }
      const result = await run(model)
      const now = performance.now()
      availableAt = now + SLOT_COOLDOWN_MS
      if (
        result.errorCode === 'rate_limit_exceeded' ||
        result.errorCode === 'too_many_requests' ||
        result.errorCode === '429'
      ) {
        blockedUntil = Math.max(
          blockedUntil,
          now + rateLimitDelay(result.retryAfter)
        )
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(models.length, CONCURRENCY) }, runSlot)
  )
}
