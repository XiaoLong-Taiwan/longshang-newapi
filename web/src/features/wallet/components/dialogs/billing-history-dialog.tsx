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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCompactContainer } from '@/hooks/use-compact-container'
import { useAuthStore } from '@/stores/auth-store'

import { useBillingHistory } from '../../hooks/use-billing-history'
import {
  BillingHistoryFilters,
  BillingHistoryPagination,
} from '../billing-history-controls'
import { BillingHistoryEntry } from '../billing-history-entry'
import { PaymentWebhookHistory } from './payment-webhook-history'

interface BillingHistoryDialogProps {
  initialKeyword?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function BillingHistoryDialog(props: BillingHistoryDialogProps) {
  const user = useAuthStore((state) => state.auth.user)
  if (!props.open) return null
  return <BillingHistoryContent key={`${user?.id}-${user?.role}`} {...props} />
}

function BillingHistoryContent({
  initialKeyword,
  open,
  onOpenChange,
}: BillingHistoryDialogProps) {
  const { t } = useTranslation()
  const [webhookScope, setWebhookScope] = useState<string | null>(null)
  const [linkedOrder, setLinkedOrder] = useState<string>()
  const { ref, compact } = useCompactContainer(640)
  const history = useBillingHistory({ tradeNo: linkedOrder, initialKeyword })
  const {
    records,
    hasFilters,
    loading,
    updating,
    error,
    completing,
    isAdmin,
    handleCompleteOrder,
    refresh,
  } = history
  const [confirmTradeNo, setConfirmTradeNo] = useState<string | null>(null)

  const handleConfirmComplete = async () => {
    if (confirmTradeNo) {
      const success = await handleCompleteOrder(confirmTradeNo)
      if (success) {
        setConfirmTradeNo(null)
      }
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('Billing History')}
        description={t(
          'View your topup transaction records and payment history'
        )}
        descriptionClassName='max-sm:sr-only'
        contentClassName='max-sm:max-w-[calc(100vw-1.5rem)] max-sm:gap-2 sm:max-w-4xl'
        bodyClassName='flex min-w-0 flex-col gap-3'
        footerClassName='py-2 sm:py-3'
        footer={
          !linkedOrder &&
          !loading &&
          !updating &&
          records.length > 0 && <BillingHistoryPagination history={history} />
        }
      >
        <div
          ref={ref}
          data-billing-content
          className='flex min-w-0 flex-col gap-3'
        >
          {linkedOrder ? (
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='font-mono text-sm wrap-anywhere'>
                {linkedOrder}
              </span>
              <Button
                variant='outline'
                size='sm'
                onClick={() => setLinkedOrder(undefined)}
              >
                {t('Back to webhook history')}
              </Button>
            </div>
          ) : (
            <BillingHistoryFilters
              history={history}
              compact={compact}
              onViewWebhooks={() => setWebhookScope('')}
            />
          )}
          {isAdmin && webhookScope != null && (
            <PaymentWebhookHistory
              initialTradeNo={webhookScope}
              open={!linkedOrder}
              onClose={() => setWebhookScope(null)}
              onViewOrder={setLinkedOrder}
            />
          )}
          {!loading && error != null && (
            <ErrorState onRetry={() => void refresh()} />
          )}
          {loading && (
            <div className='flex min-w-0 flex-col gap-2 sm:gap-3'>
              {['first', 'second', 'third', 'fourth', 'fifth'].map(
                (placeholder) => (
                  <div
                    key={placeholder}
                    className='rounded-lg border p-3 sm:p-4'
                  >
                    <div className='flex items-start justify-between'>
                      <div className='flex min-w-0 flex-1 flex-col gap-2'>
                        <Skeleton className='h-4 w-48 max-w-full' />
                        <Skeleton className='h-3 w-32 max-w-full' />
                      </div>
                      <Skeleton className='h-5 w-16' />
                    </div>
                    <div className='mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4'>
                      <Skeleton className='h-3 w-full' />
                      <Skeleton className='h-3 w-full' />
                      <Skeleton className='h-3 w-full' />
                    </div>
                  </div>
                )
              )}
            </div>
          )}
          {!loading && error == null && records.length === 0 && (
            <EmptyState
              title={t('No billing records found')}
              description={
                hasFilters || linkedOrder
                  ? t('Try adjusting your search')
                  : t('Your transaction history will appear here')
              }
              action={
                hasFilters && !linkedOrder ? (
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={history.clearFilters}
                  >
                    {t('Clear all filters')}
                  </Button>
                ) : undefined
              }
              className='min-h-40'
            />
          )}
          {!loading && records.length > 0 && (
            <div
              aria-busy={updating}
              className='flex min-w-0 flex-col gap-2 sm:gap-3'
            >
              {records.map((record) => (
                <BillingHistoryEntry
                  key={record.id}
                  record={record}
                  compact={compact}
                  adminActions={
                    isAdmin
                      ? {
                          completing: completing || updating,
                          onComplete: setConfirmTradeNo,
                          onViewWebhooks: (tradeNo) => {
                            if (!linkedOrder) setWebhookScope(tradeNo)
                            setLinkedOrder(undefined)
                          },
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          )}
        </div>
      </Dialog>

      {/* Confirm Complete Order Dialog */}
      <ConfirmDialog
        open={!!confirmTradeNo}
        onOpenChange={(value) => !value && setConfirmTradeNo(null)}
        title={t('Complete Order')}
        desc={t(
          'Are you sure you want to manually complete this order? The user will be credited with the corresponding quota.'
        )}
        handleConfirm={() => void handleConfirmComplete()}
        isLoading={completing}
        confirmText={t('Confirm')}
      />
    </>
  )
}
