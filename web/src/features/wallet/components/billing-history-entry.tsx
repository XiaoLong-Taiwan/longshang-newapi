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
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatCurrencyFromUSD,
  formatQuotaWithCurrency,
  getCurrencyDisplay,
} from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  formatTimestamp,
  getPaymentMethodName,
  getStatusConfig,
} from '../lib/billing'
import type { TopupRecord } from '../types'

interface BillingHistoryEntryProps {
  record: TopupRecord
  compact: boolean
  adminActions?: {
    completing: boolean
    onComplete: (tradeNo: string) => void
    onViewWebhooks: (tradeNo: string) => void
  }
}

export function BillingHistoryEntry({
  record,
  compact,
  adminActions,
}: BillingHistoryEntryProps) {
  const { t, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const historyAmountOptions = {
    digitsLarge: 2,
    digitsSmall: 2,
    abbreviate: false,
    locale,
  }
  const status = getStatusConfig(record.status)
  const gatewayMethod = /^epay:([^:]+):(.+)$/.exec(record.payment_method)
  const method = gatewayMethod?.[2] ?? record.payment_method
  const provider = gatewayMethod ? 'epay' : record.payment_provider
  const showTokens = getCurrencyDisplay().meta.kind === 'tokens'
  const credit =
    showTokens && record.credit_quota != null
      ? formatQuotaWithCurrency(record.credit_quota, historyAmountOptions)
      : formatCurrencyFromUSD(record.amount, historyAmountOptions)
  const payment = [record.payment_currency, formatNumber(record.money, locale)]
    .filter(Boolean)
    .join(' ')

  const methodName = getPaymentMethodName(method, t)
  const providerName =
    provider && provider !== method
      ? [getPaymentMethodName(provider, t), gatewayMethod?.[1]]
          .filter(Boolean)
          .join(' · ')
      : null
  const orderNumber = (
    <div className='flex min-w-0 items-center gap-1'>
      <code className='min-w-0 font-mono text-xs wrap-anywhere group-data-closed/order:truncate sm:text-sm'>
        {record.trade_no}
      </code>
      <CopyButton value={record.trade_no} className='size-9 sm:size-7' />
    </div>
  )
  const finishTime = (
    <div>
      <dt>{t('Finish Time')}</dt>
      <dd>
        {record.complete_time ? formatTimestamp(record.complete_time) : '—'}
      </dd>
    </div>
  )
  const actions = adminActions && (
    <div className='mt-3 flex flex-wrap justify-end gap-2 max-sm:[&_button]:h-auto max-sm:[&_button]:min-h-10 max-sm:[&_button]:min-w-0 max-sm:[&_button]:flex-1 max-sm:[&_button]:wrap-anywhere max-sm:[&_button]:whitespace-normal'>
      <Button
        size='sm'
        variant='outline'
        onClick={() => adminActions.onViewWebhooks(record.trade_no)}
      >
        {t('Order webhooks')}
      </Button>
      {record.status === 'pending' && (
        <Button
          size='sm'
          variant='outline'
          onClick={() => adminActions.onComplete(record.trade_no)}
          disabled={adminActions.completing}
        >
          {t('Complete Order')}
        </Button>
      )}
    </div>
  )

  return (
    <article
      aria-label={record.trade_no}
      className='min-w-0 rounded-lg border p-3 sm:p-4'
    >
      <div className='flex items-start justify-between gap-2'>
        <div className='min-w-0 flex-1'>
          {compact ? (
            <div className='text-sm font-medium wrap-anywhere'>
              {methodName}
            </div>
          ) : (
            orderNumber
          )}
          <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
            {formatTimestamp(record.create_time)}
            {adminActions && record.user_id != null && (
              <StatusBadge
                label={`${t('User ID')}: ${record.user_id}`}
                variant='neutral'
                size='sm'
                copyText={String(record.user_id)}
              />
            )}
          </div>
        </div>
        <StatusBadge
          label={t(status.label)}
          variant={status.variant}
          copyable={false}
          showDot
          className='shrink-0'
        />
      </div>
      <dl
        className={cn(
          'bg-muted/40 [&_dt]:text-muted-foreground mt-2 grid gap-3 rounded-lg p-2 text-sm wrap-anywhere sm:mt-3 sm:p-3 [&_dt]:mb-1 [&_dt]:text-xs',
          compact ? 'grid-cols-2' : 'grid-cols-4'
        )}
      >
        <div>
          <dt>{t('Payment')}</dt>
          <dd className='font-semibold tabular-nums'>{payment}</dd>
        </div>
        <div>
          <dt>{t('Topup Amount')}</dt>
          <dd className='font-semibold tabular-nums'>{credit}</dd>
        </div>
        {!compact && (
          <>
            <div>
              <dt>{t('Payment Method')}</dt>
              <dd>{methodName}</dd>
              {providerName && (
                <dd className='text-muted-foreground text-xs'>
                  {providerName}
                </dd>
              )}
            </div>
            {finishTime}
          </>
        )}
      </dl>
      {compact ? (
        <Collapsible
          open={expanded}
          onOpenChange={setExpanded}
          className='group/order mt-1'
        >
          <div className='flex min-w-0 items-center justify-between gap-1'>
            {orderNumber}
            <CollapsibleTrigger
              render={
                <Button variant='ghost' size='sm' className='h-10 px-1' />
              }
            >
              {t('Details')}
              <ChevronDown
                aria-hidden='true'
                data-icon='inline-end'
                className='group-data-open/order:rotate-180'
              />
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent>
            <dl className='[&_dt]:text-muted-foreground grid min-w-0 gap-1 pt-1 text-xs wrap-anywhere [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-x-2'>
              {providerName && (
                <div>
                  <dt>{t('Provider')}</dt>
                  <dd>{providerName}</dd>
                </div>
              )}
              {finishTime}
            </dl>
            {actions}
          </CollapsibleContent>
        </Collapsible>
      ) : (
        actions
      )}
    </article>
  )
}
