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
import { lazy, Suspense, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { ModelHistoryPoint, VendorSharePoint } from '../types'

const HistoryChart = lazy(() => import('./history-chart'))

type HistoryPoint = ModelHistoryPoint | VendorSharePoint

function seriesLabel(point: HistoryPoint) {
  return 'share' in point ? point.vendor : point.model
}

/** Chart and keyboard-accessible figures always share the same series and period. */
export function HistoryExplorer(props: {
  points: HistoryPoint[]
  spec: Record<string, unknown> | null
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [series, setSeries] = useState('')
  const [timestamp, setTimestamp] = useState('')
  const [table, setTable] = useState(false)
  const labels = useMemo(
    () => [...new Set(props.points.map(seriesLabel))],
    [props.points]
  )
  const active = labels.includes(series) ? series : ''
  const filtered = useMemo(
    () =>
      active
        ? props.points.filter((point) => seriesLabel(point) === active)
        : props.points,
    [props.points, active]
  )
  const times = useMemo(
    () => new Map(filtered.map((point) => [point.ts, point.label])),
    [filtered]
  )
  if (!props.points.length || !props.spec) {
    return (
      <p className='text-muted-foreground py-6 text-center text-sm'>
        {t('No history data available')}
      </p>
    )
  }
  const time = times.has(timestamp) ? timestamp : filtered.at(-1)?.ts
  const isVendor = 'share' in props.points[0]
  const label = isVendor ? t('Vendor') : t('Model')
  const percentage = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 2,
  })
  const rows = table ? filtered.filter((point) => point.ts === time) : []
  return (
    <>
      <div className='mb-3 flex flex-wrap gap-2'>
        {labels.length > 1 && (
          <NativeSelect
            aria-label={label}
            value={active}
            className='max-w-full min-w-0 flex-1 basis-40 [&_select]:min-h-10'
            onChange={(e) => setSeries(e.currentTarget.value)}
          >
            <NativeSelectOption value=''>
              {label} · {t('All')}
            </NativeSelectOption>
            {labels.map((value) => (
              <NativeSelectOption key={value} value={value}>
                {value}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        {table && (
          <NativeSelect
            aria-label={t('Time')}
            className='max-w-full min-w-0 flex-1 basis-32 [&_select]:min-h-10'
            value={time}
            onChange={(e) => setTimestamp(e.currentTarget.value)}
          >
            {Array.from(times, ([ts, text]) => (
              <NativeSelectOption key={ts} value={ts}>
                {text}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <Button
          variant='outline'
          className='h-auto min-h-10 whitespace-normal'
          onClick={() => setTable(!table)}
        >
          {table ? t('View chart') : t('View data table')}
        </Button>
      </div>
      {table ? (
        <StaticDataTable
          tableClassName='table-fixed'
          tableProps={{ 'aria-label': `${label} · ${times.get(time ?? '')}` }}
          data={rows}
          getRowKey={seriesLabel}
          columns={[
            {
              id: 'series',
              header: label,
              className: 'text-xs whitespace-normal wrap-anywhere',
              cellClassName: 'whitespace-normal wrap-anywhere',
              cell: seriesLabel,
            },
            {
              id: 'tokens',
              header: t('Tokens'),
              className: 'text-xs text-right whitespace-normal wrap-anywhere',
              cellClassName:
                'text-right tabular-nums whitespace-normal wrap-anywhere',
              cell: (point) => formatNumber(point.tokens, locale),
            },
            ...(isVendor
              ? [
                  {
                    id: 'share',
                    header: t('Share'),
                    className:
                      'text-xs text-right whitespace-normal wrap-anywhere',
                    cellClassName:
                      'text-right tabular-nums whitespace-normal wrap-anywhere',
                    cell: (point: HistoryPoint) =>
                      'share' in point ? percentage.format(point.share) : null,
                  },
                ]
              : []),
          ]}
        />
      ) : (
        <div className='h-60 sm:h-72'>
          <Suspense fallback={<Skeleton className='h-full' />}>
            <HistoryChart
              spec={{
                ...props.spec,
                data: [
                  {
                    id: isVendor ? 'vendor-share' : 'models-history',
                    values: filtered,
                  },
                ],
              }}
            />
          </Suspense>
        </div>
      )}
    </>
  )
}
