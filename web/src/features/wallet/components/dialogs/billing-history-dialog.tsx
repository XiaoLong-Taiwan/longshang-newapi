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
import { Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuthStore } from '@/stores/auth-store'

import { useBillingHistory } from '../../hooks/use-billing-history'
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
  const {
    records,
    total,
    page,
    pageSize,
    keyword,
    status,
    provider,
    stale,
    changeFilters,
    loading,
    error,
    completing,
    isAdmin,
    handlePageChange,
    handlePageSizeChange,
    handleSearch,
    handleCompleteOrder,
    refresh,
  } = useBillingHistory({ tradeNo: linkedOrder, initialKeyword })

  const [confirmTradeNo, setConfirmTradeNo] = useState<string | null>(null)

  const totalPages = Math.ceil(total / pageSize)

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
        contentClassName='flex max-h-(--dialog-available-height) flex-col max-sm:w-[calc(100vw-1.5rem)] max-sm:p-4 sm:max-w-4xl'
        contentHeight='auto'
        bodyClassName='space-y-3'
      >
        <div className='min-h-0 space-y-3'>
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
            <>
              <div className='flex items-center gap-2'>
                <div className='relative flex-1'>
                  <Search className='text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2' />
                  <Input
                    aria-label={t('Order number')}
                    placeholder={t('Search by order number...')}
                    value={keyword}
                    onChange={(e) => handleSearch(e.target.value)}
                    className='h-9 pl-10'
                  />
                </div>
                <Select
                  items={[
                    { value: '10', label: t('10 / page') },
                    { value: '20', label: t('20 / page') },
                    { value: '50', label: t('50 / page') },
                    { value: '100', label: t('100 / page') },
                  ]}
                  value={pageSize.toString()}
                  onValueChange={(value) =>
                    value !== null &&
                    handlePageSizeChange(Number.parseInt(value))
                  }
                >
                  <SelectTrigger className='h-9 w-[92px] sm:w-32'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem value='10'>{t('10 / page')}</SelectItem>
                      <SelectItem value='20'>{t('20 / page')}</SelectItem>
                      <SelectItem value='50'>{t('50 / page')}</SelectItem>
                      <SelectItem value='100'>{t('100 / page')}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              {/* Records List */}
              {isAdmin && (
                <div className='flex flex-wrap items-center gap-2'>
                  <Label htmlFor='billing-status'>{t('Status')}</Label>
                  <Select
                    value={status || 'all'}
                    onValueChange={(value) =>
                      changeFilters(
                        value === 'all' ? '' : (value ?? ''),
                        provider,
                        stale
                      )
                    }
                  >
                    <SelectTrigger id='billing-status' className='w-36'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value='all'>{t('All')}</SelectItem>
                      <SelectItem value='pending'>{t('Pending')}</SelectItem>
                      <SelectItem value='success'>{t('Success')}</SelectItem>
                      <SelectItem value='expired'>{t('Expired')}</SelectItem>
                      <SelectItem value='failed'>{t('Failed')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Label htmlFor='billing-provider'>{t('Provider')}</Label>
                  <Input
                    id='billing-provider'
                    className='w-40'
                    value={provider}
                    maxLength={50}
                    onChange={(event) =>
                      changeFilters(status, event.target.value, stale)
                    }
                  />
                  <Button
                    variant={stale ? 'secondary' : 'outline'}
                    aria-pressed={stale}
                    onClick={() => changeFilters(status, provider, !stale)}
                  >
                    {t('Pending over one hour')}
                  </Button>
                  <Button variant='outline' onClick={() => setWebhookScope('')}>
                    {t('Webhook history')}
                  </Button>
                </div>
              )}
            </>
          )}
          {isAdmin && webhookScope != null && (
            <PaymentWebhookHistory
              initialTradeNo={webhookScope}
              open={!linkedOrder}
              onClose={() => setWebhookScope(null)}
              onViewOrder={setLinkedOrder}
            />
          )}
          <div className='max-h-[min(54vh,520px)] overflow-y-auto pr-1'>
            {!loading && error != null && (
              <ErrorState onRetry={() => void refresh()} />
            )}
            {loading && (
              <div className='space-y-3'>
                {['first', 'second', 'third', 'fourth', 'fifth'].map(
                  (placeholder) => (
                    <div
                      key={placeholder}
                      className='rounded-lg border p-3 sm:p-4'
                    >
                      <div className='flex items-start justify-between'>
                        <div className='flex-1 space-y-2'>
                          <Skeleton className='h-4 w-48' />
                          <Skeleton className='h-3 w-32' />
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
                  keyword || linkedOrder
                    ? t('Try adjusting your search')
                    : t('Your transaction history will appear here')
                }
                className='min-h-40'
              />
            )}
            {!loading && records.length > 0 && (
              <div className='space-y-3'>
                {records.map((record) => (
                  <BillingHistoryEntry
                    key={record.id}
                    record={record}
                    adminActions={
                      isAdmin
                        ? {
                            completing,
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
          {/* Pagination */}
          {!linkedOrder && !loading && records.length > 0 && (
            <div className='flex flex-col items-center gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between'>
              <div className='text-muted-foreground text-xs sm:text-sm'>
                {t('Showing')} {(page - 1) * pageSize + 1}-
                {Math.min(page * pageSize, total)} {t('of')} {total}
              </div>
              <div className='flex items-center gap-2'>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => handlePageChange(page - 1)}
                  aria-label={t('Previous')}
                  disabled={page <= 1}
                  className='h-8 w-8 p-0'
                >
                  <ChevronLeft className='h-4 w-4' />
                </Button>
                <div className='text-muted-foreground flex items-center gap-1 text-sm'>
                  <span className='font-medium'>{page}</span>
                  <span>/</span>
                  <span>{totalPages}</span>
                </div>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => handlePageChange(page + 1)}
                  aria-label={t('Next')}
                  disabled={page >= totalPages}
                  className='h-8 w-8 p-0'
                >
                  <ChevronRight className='h-4 w-4' />
                </Button>
              </div>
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
