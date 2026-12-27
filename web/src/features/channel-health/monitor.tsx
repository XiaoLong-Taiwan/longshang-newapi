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
import {
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  Pause,
  Timer,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import {
  formatLatency,
  formatUptimePct,
} from '@/features/performance-metrics/lib/format'
import { cn } from '@/lib/utils'

export interface GroupMonitor {
  name: string
  model: string
  status: 'up' | 'down' | 'paused' | 'pending' | 'stale'
  source: 'traffic' | 'probe' | ''
  checked_at: number
  latency_ms: number
  availability: number | null
  history: { availability: number | null }[]
}

function CheckStatus({ status }: { status: GroupMonitor['status'] }) {
  const { t } = useTranslation()
  const states = {
    up: { label: t('Online'), variant: 'success', icon: CheckCircle2 },
    down: { label: t('Offline'), variant: 'danger', icon: CircleAlert },
    paused: { label: t('Monitoring paused'), variant: 'neutral', icon: Pause },
    pending: {
      label: t('Awaiting first check'),
      variant: 'neutral',
      icon: CircleDashed,
    },
    stale: { label: t('No recent checks'), variant: 'warning', icon: Clock3 },
  } as const
  return (
    <StatusBadge {...states[status]} copyable={false} className='max-w-full' />
  )
}

type MonitorProps = {
  monitor: GroupMonitor
  asOf: number
  clock: Intl.DateTimeFormat
}

// A single range control makes the whole strip one keyboard stop and allows
// touch scrubbing. Missing observations are distinct from 0% availability.
function HistoryStrip({ monitor, asOf, clock }: MonitorProps) {
  const { t } = useTranslation()
  const [active, setActive] = useState<number | null>(null)
  const history = monitor.history
  const last = history.length - 1
  const index = active ?? last
  const bucket = history[index]
  if (!bucket) return null
  const step = 86400 / history.length
  const end = asOf - (last - index) * step
  const range = `${clock.format((end - step) * 1000)} – ${clock.format(end * 1000)}`
  const detail = formatUptimePct(bucket.availability ?? Number.NaN)
  return (
    <div className='min-w-0 space-y-1'>
      <div
        className='focus-within:ring-ring/70 relative flex h-9 items-center gap-0.5 rounded-md focus-within:ring-2 focus-within:ring-offset-2 @3xl/monitors:gap-1'
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setActive(null)
        }}
        onPointerMove={(event) => {
          if (event.pointerType !== 'mouse') return
          const rect = event.currentTarget.getBoundingClientRect()
          const part = (event.clientX - rect.left) / rect.width
          setActive(
            Math.max(0, Math.min(last, Math.floor(part * history.length)))
          )
        }}
      >
        {history.map((item, i) => (
          <span
            key={asOf - (last - i) * step}
            aria-hidden='true'
            className={cn(
              'h-6 flex-1 rounded-[3px] motion-safe:transition-[height,opacity] sm:h-7',
              item.availability === null && 'bg-muted-foreground/20',
              item.availability === 100 && 'bg-success',
              item.availability === 0 && 'bg-destructive',
              item.availability !== null &&
                item.availability > 0 &&
                item.availability < 100 &&
                'bg-warning',
              active === i && 'h-9 sm:h-9',
              active !== null && active !== i && 'opacity-65'
            )}
          />
        ))}
        <input
          type='range'
          className='absolute inset-0 m-0 h-full w-full cursor-crosshair opacity-0'
          min={0}
          max={last}
          value={index}
          aria-label={t('Availability history for {{name}}', {
            name: monitor.name,
          })}
          aria-valuetext={`${range} · ${bucket.availability === null ? t('No data') : detail}`}
          onChange={(event) => setActive(event.currentTarget.valueAsNumber)}
          onFocus={() => setActive((current) => current ?? last)}
          onBlur={() => setActive(null)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.currentTarget.blur()
          }}
        />
      </div>
      <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-x-2 text-xs tabular-nums'>
        <span>{active === null ? t('24 hours ago') : range}</span>
        <span>{active === null ? t('Current') : detail}</span>
      </div>
    </div>
  )
}

export function MonitorRow(props: MonitorProps) {
  const { t } = useTranslation()
  const { monitor } = props
  return (
    <li className='grid min-w-0 grid-cols-1 items-center gap-3 px-4 py-5 @xl/monitors:px-6 @3xl/monitors:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] @3xl/monitors:gap-8'>
      <div className='flex min-w-0 flex-col gap-2'>
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <h3 className='min-w-0 text-base font-semibold wrap-anywhere'>
            {monitor.name}
          </h3>
          <CheckStatus status={monitor.status} />
          {monitor.source && (
            <StatusBadge
              label={
                monitor.source === 'traffic'
                  ? t('Actual request')
                  : t('Idle check')
              }
              variant='neutral'
              copyable={false}
              className='bg-muted text-xs'
            />
          )}
        </div>
        <p className='text-muted-foreground text-xs wrap-anywhere'>
          {t('Idle check model')}{' '}
          <span className='font-mono'>{monitor.model}</span>
        </p>
        <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums'>
          <span className='flex items-center gap-1.5'>
            <Timer className='size-3.5' aria-hidden />
            {t('Latency')}
            <span className='text-foreground font-medium'>
              {monitor.status === 'up'
                ? formatLatency(monitor.latency_ms)
                : '—'}
            </span>
          </span>
          {monitor.checked_at > 0 && (
            <span>
              {t('Last observation')}{' '}
              {props.clock.format(monitor.checked_at * 1000)}
            </span>
          )}
        </div>
      </div>
      <div className='min-w-0 space-y-1'>
        <div className='flex items-center justify-between gap-2'>
          <span className='text-muted-foreground text-xs'>
            {t('Availability (last 24h)')}
          </span>
          <span className='font-mono text-sm font-semibold tabular-nums'>
            {formatUptimePct(monitor.availability ?? Number.NaN)}
          </span>
        </div>
        <HistoryStrip {...props} />
      </div>
    </li>
  )
}
