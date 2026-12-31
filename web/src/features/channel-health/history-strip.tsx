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
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  memo,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent } from '@/components/ui/popover'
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

// React Query retains the same history array when only the report clock
// advances. Keep the accessible timestamp live without rebuilding the bars.
const HistoryBars = memo(function HistoryBars({
  history,
  active,
}: {
  history: MonitorProps['monitor']['history']
  active: number | null
}) {
  const last = history.length - 1
  const step = 86400 / history.length
  return history.map((item, i) => (
    <span
      key={(last - i) * step}
      aria-hidden='true'
      className={cn(
        'h-6 flex-1 rounded-[3px] motion-safe:transition-[height,opacity] sm:h-7',
        segmentColors[segmentStatus(item)],
        active === i && 'h-9 sm:h-9',
        active !== null && active !== i && 'opacity-65'
      )}
    />
  ))
})

// A single range control makes the whole strip one keyboard stop and allows
// touch scrubbing. Missing observations are distinct from 0% availability.
export function HistoryStrip(props: MonitorProps) {
  const { monitor, asOf, clock, locale, labels } = props
  const { t } = useTranslation()
  const [active, setActive] = useState<number | null>(null)
  const [touch, setTouch] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const slider = useRef<HTMLInputElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const detailsId = useId()
  const inspecting = active !== null
  const showTooltip = inspecting && !touch
  const { onInspect } = props
  const select = useCallback(
    (value: number | null) => {
      setActive(value)
      if (value === null) setTouch(false)
      const nextInspecting = value !== null
      if (inspecting !== nextInspecting) onInspect(nextInspecting)
    },
    [inspecting, onInspect]
  )

  function closeDetails() {
    slider.current?.focus({ preventScroll: true })
    select(null)
  }

  useEffect(() => {
    if (!inspecting) return
    function dismiss(event: Event) {
      if (
        event.target instanceof Node &&
        (container.current?.contains(event.target) ||
          popup.current?.contains(event.target))
      ) {
        return
      }
      select(null)
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [inspecting, select])
  const history = monitor.history
  const last = history.length - 1
  const index = Math.min(active ?? last, last)
  const bucket = history[index]
  if (!bucket) return null
  const step = 86400 / history.length
  const end = asOf - (last - index) * step
  const range = clock.formatRange((end - step) * 1000, end * 1000)
  const detail = formatUptimePct(bucket.availability ?? Number.NaN, locale)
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
    setTouch(event.pointerType === 'touch' || event.pointerType === 'pen')
    select(Math.max(0, Math.min(last, Math.floor(part * history.length))))
  }

  const details = (
    <>
      {' '}
      <span className='font-semibold'>{range}</span>
      <span className='group-health-colors flex items-center gap-1.5'>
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
      {noTiming && <span className='text-muted-foreground'>{noTiming}</span>}
      {bucket.availability !== null && bucket.availability < 100 && (
        <span>{t('Availability takes priority over latency.')}</span>
      )}
    </>
  )
  return (
    <div
      ref={container}
      className='flex min-w-0 flex-col gap-1'
      onBlur={(event) => {
        // Safari can blur the range without focusing the tapped popup button.
        if (
          touch &&
          (!event.relatedTarget || popup.current?.contains(event.relatedTarget))
        ) {
          return
        }
        if (!event.currentTarget.contains(event.relatedTarget)) select(null)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          closeDetails()
        }
      }}
    >
      <div className='focus-within:ring-ring/70 relative flex h-9 items-center gap-0.5 rounded-md focus-within:ring-2 focus-within:ring-offset-2 @3xl/monitors:gap-1'>
        <HistoryBars history={history} active={inspecting ? index : null} />
        <Tooltip
          open={showTooltip}
          trackCursorAxis='x'
          onOpenChange={(open, { reason }) => {
            if (
              !open &&
              (reason === 'escape-key' || reason === 'outside-press')
            ) {
              select(null)
            }
          }}
        >
          <TooltipTrigger
            closeOnClick={false}
            delay={0}
            render={
              <input
                ref={slider}
                type='range'
                className='absolute inset-0 m-0 h-full w-full cursor-crosshair touch-pan-y opacity-0'
                min={0}
                max={last}
                value={index}
                aria-label={t('Availability history for {{name}}', {
                  name: monitor.name,
                })}
                aria-valuetext={description}
                aria-controls={inspecting && touch ? detailsId : undefined}
                onPointerEnter={inspectPointer}
                onPointerDown={inspectPointer}
                onPointerMove={inspectPointer}
                onPointerLeave={(event) => {
                  if (
                    event.pointerType === 'mouse' &&
                    document.activeElement !== event.currentTarget
                  ) {
                    select(null)
                  }
                }}
                onChange={(event) => select(event.currentTarget.valueAsNumber)}
                onFocus={() => {
                  if (active === null) select(last)
                }}
              />
            }
          />
          <TooltipContent
            role='tooltip'
            sideOffset={8}
            className='bg-popover text-popover-foreground ring-foreground/10 [&>[data-side]]:bg-popover max-w-[min(18rem,90vw)] flex-col items-stretch gap-1.5 py-2.5 wrap-anywhere tabular-nums shadow-md ring-1'
          >
            {details}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-x-2 text-xs tabular-nums'>
        <span>{showTooltip ? range : t('24 hours ago')}</span>
        <span>{showTooltip ? detail : t('Current')}</span>
      </div>
      {inspecting && touch && (
        <Popover
          open
          onOpenChange={(open, { reason }) => {
            if (!open && reason === 'escape-key') closeDetails()
          }}
        >
          <PopoverContent
            ref={popup}
            id={detailsId}
            anchor={slider}
            side='top'
            sideOffset={8}
            collisionPadding={12}
            initialFocus={false}
            finalFocus={false}
            role='region'
            aria-label={t('View details')}
            className='max-h-(--available-height) max-w-(--available-width) gap-1.5 overflow-y-auto overscroll-contain p-3 wrap-anywhere tabular-nums'
          >
            <div aria-live='polite' className='flex flex-col gap-1.5'>
              {details}
            </div>
            <div className='flex flex-wrap justify-between gap-2'>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-11'
                aria-label={t('Previous')}
                disabled={index <= 0}
                onClick={() => select(index - 1)}
              >
                <ChevronLeft />
              </Button>
              <span className='self-center'>
                {formatNumber(index + 1, locale)} /{' '}
                {formatNumber(history.length, locale)}
              </span>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-11'
                aria-label={t('Next')}
                disabled={index >= last}
                onClick={() => select(index + 1)}
              >
                <ChevronRight />
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='size-11'
                aria-label={t('Close')}
                onClick={closeDetails}
              >
                <X />
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
