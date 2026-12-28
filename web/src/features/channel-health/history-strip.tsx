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
import { type PointerEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatUptimePct } from '@/features/performance-metrics/lib/format'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { segmentColors, segmentStatus } from './latency'
import type { MonitorProps } from './monitor'

// A single range control makes the whole strip one keyboard stop and allows
// touch scrubbing. Missing observations are distinct from 0% availability.
export function HistoryStrip(props: MonitorProps) {
  const { monitor, asOf, clock, locale, labels } = props
  const { t } = useTranslation()
  const [active, setActive] = useState<number | null>(null)
  const history = monitor.history
  const last = history.length - 1
  const index = Math.min(active ?? last, last)
  const bucket = history[index]
  if (!bucket) return null
  const step = 86400 / history.length
  const end = asOf - (last - index) * step
  const range = clock.formatRange((end - step) * 1000, end * 1000)
  const detail = formatUptimePct(bucket.availability ?? Number.NaN)
  const status = segmentStatus(bucket)
  const label = labels[status]
  const summary = bucket.availability === null ? label : `${label} · ${detail}`
  const timings: [string, string][] = []
  if (bucket.latency_ms != null) {
    timings.push([
      t('Average latency'),
      t('{{value}}ms', { value: formatNumber(bucket.latency_ms, locale) }),
    ])
  }
  if (bucket.max_latency_ms != null) {
    timings.push([
      t('Peak latency'),
      t('{{value}}ms', { value: formatNumber(bucket.max_latency_ms, locale) }),
    ])
  }
  const noTiming =
    bucket.availability !== null && !timings.length
      ? t('No latency data available')
      : ''
  const colorBasis =
    bucket.availability === 100 &&
    bucket.max_latency_ms == null &&
    bucket.latency_ms != null
      ? t('Color based on average latency')
      : ''
  const description = [
    range,
    summary,
    ...timings.map(([name, value]) => `${name} ${value}`),
    noTiming,
    colorBasis,
  ]
    .filter(Boolean)
    .join(' · ')

  function inspectPointer(event: PointerEvent<HTMLInputElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width) return
    const part = (event.clientX - rect.left) / rect.width
    setActive(Math.max(0, Math.min(last, Math.floor(part * history.length))))
  }

  return (
    <div className='min-w-0 space-y-1'>
      <div className='focus-within:ring-ring/70 relative flex h-9 items-center gap-0.5 rounded-md focus-within:ring-2 focus-within:ring-offset-2 @3xl/monitors:gap-1'>
        {history.map((item, i) => (
          <span
            key={asOf - (last - i) * step}
            aria-hidden='true'
            className={cn(
              'h-6 flex-1 rounded-[3px] motion-safe:transition-[height,opacity] sm:h-7',
              segmentColors[segmentStatus(item)],
              active !== null && index === i && 'h-9 sm:h-9',
              active !== null && index !== i && 'opacity-65'
            )}
          />
        ))}
        <Tooltip
          open={active !== null}
          trackCursorAxis='x'
          onOpenChange={(open, { reason }) => {
            if (
              !open &&
              (reason === 'escape-key' || reason === 'outside-press')
            ) {
              setActive(null)
            }
          }}
        >
          <TooltipTrigger
            closeOnClick={false}
            delay={0}
            render={
              <input
                type='range'
                className='absolute inset-0 m-0 h-full w-full cursor-crosshair opacity-0'
                min={0}
                max={last}
                value={index}
                aria-label={t('Availability history for {{name}}', {
                  name: monitor.name,
                })}
                aria-valuetext={description}
                onPointerEnter={inspectPointer}
                onPointerDown={inspectPointer}
                onPointerMove={inspectPointer}
                onPointerLeave={(event) => {
                  if (event.pointerType !== 'touch') setActive(null)
                }}
                onChange={(event) =>
                  setActive(event.currentTarget.valueAsNumber)
                }
                onFocus={() => setActive((current) => current ?? last)}
                onBlur={() => setActive(null)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') event.currentTarget.blur()
                }}
              />
            }
          />
          <TooltipContent
            role='tooltip'
            sideOffset={8}
            className='bg-popover text-popover-foreground ring-foreground/10 [&>[data-side]]:bg-popover max-w-[min(18rem,90vw)] flex-col items-stretch gap-1.5 py-2.5 wrap-anywhere tabular-nums shadow-md ring-1'
          >
            <span className='font-semibold'>{range}</span>
            <span className='flex items-center gap-1.5'>
              <span
                aria-hidden
                className={cn(
                  'size-2.5 shrink-0 rounded-[3px]',
                  segmentColors[status]
                )}
              />
              {summary}
            </span>
            {timings.map(([name, value]) => (
              <span
                key={name}
                className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5'
              >
                <span className='text-muted-foreground'>{name}</span>
                <strong className='whitespace-nowrap'>{value}</strong>
              </span>
            ))}
            {colorBasis && (
              <span className='text-muted-foreground'>{colorBasis}</span>
            )}
            {noTiming && (
              <span className='text-muted-foreground'>{noTiming}</span>
            )}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-x-2 text-xs tabular-nums'>
        <span>{active === null ? t('24 hours ago') : range}</span>
        <span>{active === null ? t('Current') : detail}</span>
      </div>
    </div>
  )
}
