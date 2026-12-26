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
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useDebounce } from '@/hooks/use-debounce'
import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

type WebhookEvent = {
  event_id: string
  created_at: number
  status: number
  request_id: string
  other?: {
    op?: {
      params?: {
        provider?: string
        verified?: boolean
        trade_no?: string
        order_status?: string
        event_type?: string
      }
    }
  }
}

interface PaymentWebhookHistoryProps {
  open: boolean
  onClose: () => void
  initialTradeNo: string
  onViewOrder: (tradeNo: string) => void
}

export function PaymentWebhookHistory({
  open,
  onClose,
  initialTradeNo,
  onViewOrder,
}: PaymentWebhookHistoryProps) {
  const { t } = useTranslation()
  const userID = useAuthStore((state) => state.auth.user?.id)
  const [tradeNo, setTradeNo] = useState(initialTradeNo)
  const [requestID, setRequestID] = useState('')
  const order = useDebounce(tradeNo.trim())
  const request = useDebounce(requestID.trim())
  const editing = order !== tradeNo.trim() || request !== requestID.trim()
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['payment-webhooks', userID, page, order, request],
    enabled: open && !editing,
    queryFn: async () => {
      const response = await api.get<{
        success: boolean
        data: { items: WebhookEvent[]; total: number }
      }>('/api/user/topup/webhooks', {
        params: {
          p: page,
          page_size: 20,
          ...(order ? { trade_no: order } : {}),
          ...(request ? { request_id: request } : {}),
        },
      })
      return requireServerSuccess(response.data).data
    },
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t('Webhook history')}
      contentClassName='sm:max-w-5xl'
      bodyClassName='space-y-4'
    >
      <p className='text-muted-foreground text-sm'>
        {t(
          'Webhook verification and order settlement are recorded separately. Historical events begin after this update.'
        )}
      </p>
      <div className='flex flex-col gap-2 sm:flex-row'>
        <Input
          aria-label={t('Order number')}
          placeholder={t('Order number')}
          maxLength={255}
          value={tradeNo}
          onChange={(event) => {
            setTradeNo(event.target.value)
            setPage(1)
          }}
        />
        <Input
          aria-label={t('Request ID')}
          placeholder={t('Request ID')}
          maxLength={64}
          value={requestID}
          onChange={(event) => {
            setRequestID(event.target.value)
            setPage(1)
          }}
        />
        <Button
          variant='outline'
          disabled={query.isFetching || editing}
          onClick={() => void query.refetch()}
        >
          {t('Refresh')}
        </Button>
      </div>
      {(editing || query.isPending) && <LoadingState />}
      {!editing && query.isError && (
        <ErrorState onRetry={() => void query.refetch()} />
      )}
      {!editing && query.data && !query.isError && (
        <>
          <StaticDataTable
            data={query.data.items}
            getRowKey={(row) => row.event_id}
            emptyContent={t('No records found')}
            columns={[
              {
                id: 'time',
                header: t('Time'),
                cell: (row) => formatTimestampToDate(row.created_at),
              },
              {
                id: 'provider',
                header: t('Provider'),
                cell: (row) => row.other?.op?.params?.provider ?? '—',
              },
              {
                id: 'order',
                header: t('Order number'),
                cell: (row) => {
                  const tradeNo = row.other?.op?.params?.trade_no
                  if (!tradeNo) return '—'
                  return (
                    <Button
                      variant='link'
                      size='sm'
                      className='h-auto max-w-40 justify-start truncate p-0 font-mono text-xs'
                      title={tradeNo}
                      onClick={() => onViewOrder(tradeNo)}
                    >
                      {tradeNo}
                    </Button>
                  )
                },
              },
              {
                id: 'verified',
                header: t('Signature verified'),
                cell: (row) =>
                  row.other?.op?.params?.verified ? t('Yes') : t('No'),
              },
              { id: 'http', header: 'HTTP', cell: (row) => row.status },
              {
                id: 'status',
                header: t('Order status'),
                cell: (row) => {
                  const status = row.other?.op?.params?.order_status
                  const labels: Record<string, string> = {
                    pending: t('Pending'),
                    success: t('Success'),
                    expired: t('Expired'),
                    failed: t('Failed'),
                  }
                  return status ? (labels[status] ?? status) : '—'
                },
              },
              {
                id: 'request',
                header: t('Request ID'),
                cell: (row) => (
                  <div className='flex items-center gap-1'>
                    <code
                      className='max-w-32 truncate text-xs'
                      title={row.request_id}
                    >
                      {row.request_id}
                    </code>
                    <CopyButton
                      value={row.request_id}
                      aria-label={t('Copy request ID')}
                    />
                  </div>
                ),
              },
            ]}
          />
          <div className='flex items-center justify-end gap-2'>
            <Button
              variant='outline'
              disabled={page <= 1 || query.isFetching}
              onClick={() => setPage((value) => value - 1)}
            >
              {t('Previous')}
            </Button>
            <span>{page}</span>
            <Button
              variant='outline'
              disabled={page * 20 >= query.data.total || query.isFetching}
              onClick={() => setPage((value) => value + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  )
}
