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
import type { TFunction } from 'i18next'

export interface HistoryBucket {
  availability: number | null
  latency_ms?: number | null
  max_latency_ms?: number | null
}

export const fastMs = 1_000
export const regularMs = 3_000
export const slowMs = 10_000
export const verySlowMs = 30_000

export function responseStatus(latencyMs: number | null | undefined) {
  if (latencyMs == null) return 'up'
  if (latencyMs > verySlowMs) return 'verySlow'
  if (latencyMs > slowMs) return 'slow'
  return 'up'
}

export function segmentStatus(bucket: HistoryBucket) {
  if (bucket.availability === null) return 'missing'
  if (bucket.availability === 0) return 'down'
  if (bucket.availability < 100) return 'partial'
  // A fast average can hide a slow response in a busy half hour.
  const peak = bucket.max_latency_ms ?? bucket.latency_ms
  if (peak == null) return 'untimed'
  if (peak <= fastMs) return 'fast'
  if (peak <= regularMs) return 'regular'
  return responseStatus(peak)
}

export const segmentColors = {
  fast: 'bg-info',
  regular: 'bg-chart-2',
  up: 'bg-success',
  slow: 'bg-warning',
  verySlow: 'bg-orange-600',
  partial: 'bg-chart-4 border-b-4 border-foreground/75',
  down: 'bg-destructive border-y-4 border-foreground/75',
  untimed: 'bg-muted-foreground',
  missing:
    'bg-muted-foreground/20 border border-dashed border-muted-foreground',
}

export function segmentLabels(t: TFunction) {
  const online = t('Online')
  return {
    fast: online,
    regular: online,
    up: online,
    untimed: online,
    slow: t('Slow response'),
    verySlow: t('Very slow response'),
    partial: t('Partial outage'),
    down: t('Offline'),
    missing: t('No data'),
  }
}

export type SegmentLabels = ReturnType<typeof segmentLabels>
