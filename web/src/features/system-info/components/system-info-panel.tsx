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
import { RefreshCw, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampRelative, formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'

type SystemInfoPanelHeaderProps = {
  icon: LucideIcon
  title: string
  description: string
  interval: number
  paused?: boolean
  loading: boolean
  fetching: boolean
  onRefresh: () => void
  action?: ReactNode
}

export function SystemInfoPanelHeader(props: SystemInfoPanelHeaderProps) {
  const { t } = useTranslation()
  const refreshing = props.fetching && !props.loading

  return (
    <div className='@container border-b px-3 py-2.5 sm:px-5 sm:py-3'>
      <div className='grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 wrap-anywhere @3xl:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto]'>
        <IconBadge size='sm' className='row-span-2'>
          <props.icon />
        </IconBadge>
        <h3 className='self-end text-sm font-semibold'>{props.title}</h3>
        <span
          className='text-muted-foreground col-start-2 row-start-2 flex items-center gap-1.5 self-start text-xs text-pretty @3xl:col-start-3 @3xl:row-span-2 @3xl:row-start-1 @3xl:self-center'
          aria-live='polite'
        >
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              props.paused ? 'bg-muted-foreground/40' : 'bg-emerald-500'
            )}
            aria-hidden='true'
          />
          {props.paused
            ? t('Live refresh pauses when no task is running')
            : t('Auto-refreshing every {{seconds}}s', {
                seconds: props.interval / 1000,
              })}
        </span>
        <p className='text-muted-foreground col-span-full mt-1 text-xs @3xl:col-span-1 @3xl:col-start-2 @3xl:row-start-2 @3xl:mt-0'>
          {props.description}
        </p>
        {props.action && (
          <div className='col-span-full mt-1 justify-self-end @3xl:col-span-1 @3xl:col-start-4 @3xl:row-span-2 @3xl:row-start-1 @3xl:mt-0'>
            {props.action}
          </div>
        )}
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='-col-start-2 row-span-2 row-start-1 min-h-10 @max-xs:size-11 @3xl:min-h-0'
          onClick={props.onRefresh}
          disabled={props.fetching}
          aria-label={t('Refresh')}
        >
          <RefreshCw
            className={cn('size-3.5', refreshing && 'animate-spin')}
            aria-hidden='true'
          />
          <span className='@max-xs:sr-only'>
            {refreshing ? t('Refreshing...') : t('Refresh')}
          </span>
        </Button>
      </div>
    </div>
  )
}

export function SystemInfoTimestamp(props: { timestamp: number }) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const absolute = formatTimestampToDate(props.timestamp)
  return (
    <span title={absolute} className='contents tabular-nums in-[td]:inline'>
      <span>{formatTimestampRelative(props.timestamp, 'seconds', locale)}</span>
      <span className='text-muted-foreground basis-full font-mono in-[td]:hidden'>
        {absolute}
      </span>
    </span>
  )
}
