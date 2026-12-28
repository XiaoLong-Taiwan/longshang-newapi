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
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { formatUptimePct } from '@/features/performance-metrics/lib/format'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { HistoryStrip } from './history-strip'
import {
  type HistoryBucket,
  responseStatus,
  type SegmentLabels,
} from './latency'

export interface GroupMonitor {
  name: string
  model: string
  status: 'up' | 'down' | 'paused' | 'pending' | 'stale'
  source: 'traffic' | 'probe' | ''
  checked_at: number
  latency_ms: number
  availability: number | null
  history: HistoryBucket[]
}

function CheckStatus({
  monitor,
  labels,
}: Pick<MonitorProps, 'monitor' | 'labels'>) {
  const { t } = useTranslation()
  const status =
    monitor.status === 'up'
      ? responseStatus(monitor.latency_ms)
      : monitor.status
  const states = {
    up: { label: labels.up, variant: 'success', icon: CheckCircle2 },
    slow: { label: labels.slow, variant: 'warning', icon: Timer },
    verySlow: { label: labels.verySlow, variant: 'warning', icon: Timer },
    down: { label: labels.down, variant: 'danger', icon: CircleAlert },
    paused: { label: t('Monitoring paused'), variant: 'neutral', icon: Pause },
    pending: {
      label: t('Awaiting first check'),
      variant: 'neutral',
      icon: CircleDashed,
    },
    stale: { label: t('No recent checks'), variant: 'warning', icon: Clock3 },
  } as const
  return (
    <StatusBadge
      {...states[status]}
      copyable={false}
      className={cn(
        'max-w-full',
        status === 'verySlow' && 'text-orange-700 dark:text-orange-400'
      )}
    />
  )
}

export type MonitorProps = {
  monitor: GroupMonitor
  asOf: number
  onInspect: (inspecting: boolean) => void
  clock: Intl.DateTimeFormat
  locale: string | undefined
  labels: SegmentLabels
}

export function MonitorRow(props: MonitorProps) {
  const { t } = useTranslation()
  const { monitor } = props
  return (
    <li className='grid min-w-0 grid-cols-1 items-center gap-2 px-4 py-3 sm:gap-3 sm:py-5 @xl/monitors:px-6 @3xl/monitors:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] @3xl/monitors:gap-8'>
      <div className='flex min-w-0 flex-col gap-2'>
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <h3 className='min-w-0 text-base font-semibold wrap-anywhere'>
            {monitor.name}
          </h3>
          <CheckStatus monitor={monitor} labels={props.labels} />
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
              {monitor.status === 'up' && monitor.latency_ms > 0
                ? t('{{value}}ms', {
                    value: formatNumber(monitor.latency_ms, props.locale),
                  })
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
            {formatUptimePct(monitor.availability ?? Number.NaN, props.locale)}
          </span>
        </div>
        <HistoryStrip {...props} />
      </div>
    </li>
  )
}
