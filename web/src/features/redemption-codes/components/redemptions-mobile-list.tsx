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
import type { Table as TanstackTable } from '@tanstack/react-table'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DISABLED_ROW_MOBILE, MobileCardList } from '@/components/data-table'
import { MaskedValueDisplay } from '@/components/masked-value-display'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { formatQuota, formatTimestampToDate } from '@/lib/format'

import { REDEMPTION_STATUS, REDEMPTION_STATUSES } from '../constants'
import { isRedemptionExpired } from '../lib'
import type { Redemption } from '../types'
import { DataTableRowActions } from './data-table-row-actions'

interface RedemptionsMobileListProps {
  table: TanstackTable<Redemption>
  isLoading: boolean
  emptyTitle: string
  emptyDescription: string
}

export function RedemptionsMobileList(props: RedemptionsMobileListProps) {
  const { t } = useTranslation()

  return (
    <MobileCardList
      {...props}
      enableRowSelection
      getRowClassName={({ original }) =>
        original.status !== REDEMPTION_STATUS.ENABLED ||
        isRedemptionExpired(original.expired_time, original.status)
          ? DISABLED_ROW_MOBILE
          : undefined
      }
      renderRowContent={(row) => {
        const redemption = row.original
        const expired = isRedemptionExpired(
          redemption.expired_time,
          redemption.status
        )
        const statusConfig = REDEMPTION_STATUSES[redemption.status]
        const maskedKey = `${redemption.key.slice(0, 8)}******${redemption.key.slice(-8)}`

        return (
          <div className='space-y-2'>
            <div className='flex items-start justify-between gap-2'>
              <div className='min-w-0'>
                <div className='text-sm font-semibold wrap-anywhere'>
                  {redemption.name}
                </div>
                <div className='text-muted-foreground text-[11px]'>
                  {t('Redemption Code')}
                </div>
              </div>
              {expired ? (
                <StatusBadge
                  label={t('Expired')}
                  variant='warning'
                  copyable={false}
                />
              ) : (
                statusConfig && (
                  <StatusBadge
                    label={t(statusConfig.labelKey)}
                    variant={statusConfig.variant}
                    copyable={false}
                  />
                )
              )}
            </div>

            <div className='flex min-w-0 items-center justify-between gap-2'>
              <div className='min-w-0 flex-1 [&_button:first-child]:max-w-full [&_button:first-child]:truncate [&_button:first-child]:px-0'>
                <MaskedValueDisplay
                  label={t('Full Code')}
                  fullValue={redemption.key}
                  maskedValue={maskedKey}
                  copyTooltip={t('Copy code')}
                  copyAriaLabel={t('Copy redemption code')}
                />
              </div>
              <DataTableRowActions row={row} />
            </div>

            <Collapsible className='group/code'>
              <div className='flex min-w-0 flex-wrap items-center justify-between gap-x-2 text-xs'>
                <div className='flex min-w-0 flex-wrap gap-x-1'>
                  <span className='text-muted-foreground'>{t('Quota')}</span>
                  <span className='font-medium wrap-anywhere tabular-nums'>
                    {formatQuota(redemption.quota)}
                  </span>
                </div>
                <CollapsibleTrigger
                  render={
                    <Button variant='ghost' size='sm' className='h-10 px-1' />
                  }
                >
                  {t('Details')}
                  <ChevronDown
                    aria-hidden='true'
                    data-icon='inline-end'
                    className='group-data-open/code:rotate-180'
                  />
                </CollapsibleTrigger>
              </div>
              <CollapsibleContent>
                <dl className='[&_dt]:text-muted-foreground bg-muted/40 grid min-w-0 gap-2 rounded-md p-2 text-xs wrap-anywhere tabular-nums [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-x-2'>
                  <div>
                    <dt>{t('ID')}</dt>
                    <dd>
                      <TableId value={redemption.id} />
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Created')}</dt>
                    <dd>{formatTimestampToDate(redemption.created_time)}</dd>
                  </div>
                  <div>
                    <dt>{t('Expires')}</dt>
                    <dd>
                      {redemption.expired_time
                        ? formatTimestampToDate(redemption.expired_time)
                        : t('Never')}
                    </dd>
                  </div>
                  {redemption.used_user_id > 0 && (
                    <div>
                      <dt>{t('Redeemed By')}</dt>
                      <dd>
                        {t('User {{id}}', { id: redemption.used_user_id })}
                      </dd>
                    </div>
                  )}
                  {redemption.redeemed_time > 0 && (
                    <div>
                      <dt>{t('Redeemed at')}</dt>
                      <dd>{formatTimestampToDate(redemption.redeemed_time)}</dd>
                    </div>
                  )}
                </dl>
              </CollapsibleContent>
            </Collapsible>
          </div>
        )
      }}
    />
  )
}
