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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { formatTimestampToDate } from '@/lib/format'

import type { useCheckoutStatus } from '../hooks/use-checkout-status'

interface CheckoutNoticeProps {
  checkout: ReturnType<typeof useCheckoutStatus>
  onHistory: (tradeNo?: string) => void
}

export function CheckoutNotice({ checkout, onHistory }: CheckoutNoticeProps) {
  const { t } = useTranslation()
  const { order, status, hint, error, checking } = checkout
  if (!order && !hint) return null

  const pending = !status || status === 'pending'
  let title = t('Payment confirmation pending')
  if (!order) title = t('Check your order status in billing history.')
  if (hint === 'cancel') title = t('Checkout cancelled')
  if (hint === 'fail' || error) title = t('Unable to confirm payment')
  if (status === 'expired') title = t('Expired')
  if (status === 'failed') title = t('Payment failed')
  if (status === 'success') title = t('Payment confirmed')

  return (
    <Alert
      role='status'
      className='flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4'
    >
      <div className='min-w-0 space-y-1'>
        <AlertTitle>{title}</AlertTitle>
        {order && (
          <AlertDescription>
            <div className='flex flex-wrap items-center gap-1'>
              <span>
                {order.kind === 'subscription'
                  ? t('Subscription')
                  : t('Top-up')}
              </span>
              <code className='font-mono text-xs wrap-anywhere'>
                {order.tradeNo}
              </code>
              <CopyButton value={order.tradeNo} className='size-7' />
            </div>
            {pending && (
              <>
                <p>{t('Check this order before paying again.')}</p>
                {!error && (
                  <p>
                    {checkout.paused && !checking
                      ? t('Automatic checks paused')
                      : t('Checking payment automatically')}
                  </p>
                )}
                {checkout.checkedAt > 0 && (
                  <p className='text-xs tabular-nums'>
                    {t('Last check time')}{' '}
                    {formatTimestampToDate(checkout.checkedAt, 'milliseconds')}
                  </p>
                )}
              </>
            )}
          </AlertDescription>
        )}
      </div>
      <div className='flex flex-wrap gap-2'>
        {order && pending && (
          <Button
            size='sm'
            variant='outline'
            disabled={checking}
            onClick={() => void checkout.refresh()}
          >
            {t('Refresh')}
          </Button>
        )}
        {(!order || order.kind === 'topup' || status === 'success') && (
          <Button
            size='sm'
            variant='outline'
            onClick={() => onHistory(order?.tradeNo)}
          >
            {t('Billing History')}
          </Button>
        )}
        <Button size='sm' variant='ghost' onClick={checkout.dismiss}>
          {t('Close')}
        </Button>
      </div>
    </Alert>
  )
}
