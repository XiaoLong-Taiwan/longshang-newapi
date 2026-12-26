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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTablePagination,
  DataTableView,
  useDataTable,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import type { AdminUserTokenAction } from '@/features/auth/secure-verification'
import { API_KEY_STATUS, API_KEY_STATUSES } from '@/features/keys/constants'
import type { ApiKey } from '@/features/keys/types'

import { getManagedUserTokens, manageUserToken } from '../api'
import { useUsers } from './users-provider'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: { id: number; username: string }
}

export function UserTokensDialog(props: Props) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { requestVerification, verificationActive } = useUsers()
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const page = pagination.pageIndex + 1
  const [deleting, setDeleting] = useState<ApiKey | null>(null)
  const query = useQuery({
    queryKey: ['managed-user-tokens', props.user.id, page, pagination.pageSize],
    queryFn: () =>
      getManagedUserTokens(props.user.id, page, pagination.pageSize),
    enabled: props.open,
  })
  const mutation = useMutation({
    mutationFn: async (input: {
      token: ApiKey
      action: AdminUserTokenAction
    }) => {
      const labels = {
        enable: t('Enable'),
        disable: t('Disable'),
        delete: t('Delete'),
      }
      const proof = await requestVerification({
        scope: 'admin.user.token.manage',
        context: {
          user_id: props.user.id,
          token_id: input.token.id,
          action: input.action,
        },
        title: `${labels[input.action]} · ${t('API Key')}`,
        description: `${props.user.username} · ${input.token.name} (#${input.token.id})`,
      })
      if (!proof) return null
      return manageUserToken(
        props.user.id,
        input.token.id,
        input.action,
        proof.proof_token
      )
    },
    onSuccess: async (result, input) => {
      if (!result) return
      if (
        input.action === 'delete' &&
        query.data?.data?.items.length === 1 &&
        page > 1
      ) {
        setPagination((current) => ({
          ...current,
          pageIndex: Math.max(0, current.pageIndex - 1),
        }))
      }
      setDeleting(null)
      await client.invalidateQueries({
        queryKey: ['managed-user-tokens', props.user.id],
      })
    },
  })
  const items = query.data?.data?.items ?? []
  const total = query.data?.data?.total ?? 0

  const { table } = useDataTable<ApiKey>({
    data: items,
    totalCount: total,
    pagination,
    onPaginationChange: setPagination,
    manualPagination: true,
    getRowId: (token) => String(token.id),
    columns: [
      {
        id: 'key',
        header: t('API Key'),
        cell: ({ row }) => {
          const token = row.original
          const status =
            API_KEY_STATUSES[token.status] ??
            API_KEY_STATUSES[API_KEY_STATUS.DISABLED]
          return (
            <div className='flex min-w-32 flex-col items-start gap-1 py-1 whitespace-normal'>
              <span className='max-w-full font-medium [overflow-wrap:anywhere]'>
                {token.name}
              </span>
              <code
                className='text-muted-foreground break-all'
                data-table-text='secondary'
              >
                sk-{token.key}
              </code>
              <StatusBadge
                label={t(status.label)}
                variant={status.variant}
                copyable={false}
              />
            </div>
          )
        },
      },
      {
        id: 'actions',
        header: t('Actions'),
        meta: { pinned: 'right' as const },
        cell: ({ row }) => {
          const token = row.original
          const enabled = token.status === API_KEY_STATUS.ENABLED
          return (
            <div className='flex flex-col justify-end gap-2 sm:flex-row'>
              <Button
                size='sm'
                variant='outline'
                disabled={mutation.isPending}
                onClick={() =>
                  mutation.mutate({
                    token,
                    action: enabled ? 'disable' : 'enable',
                  })
                }
              >
                {enabled ? t('Disable') : t('Enable')}
              </Button>
              <Button
                size='sm'
                variant='destructive'
                disabled={mutation.isPending}
                onClick={() => setDeleting(token)}
              >
                {t('Delete')}
              </Button>
            </div>
          )
        },
      },
    ],
  })

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={t('Manage API keys')}
        description={props.user.username}
        footer={
          table.getPageCount() > 1 && (
            <DataTablePagination table={table} compact />
          )
        }
      >
        {query.isError ? (
          <ErrorState onRetry={() => void query.refetch()} />
        ) : (
          <DataTableView
            table={table}
            isLoading={query.isPending}
            containerProps={{ 'aria-busy': query.isFetching }}
            emptyTitle={t('No API keys found')}
            getColumnClassName={(id) =>
              id === 'actions' ? 'w-px text-right' : 'max-w-0'
            }
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleting) && !verificationActive}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('Delete API key')}
        desc={deleting?.name ?? ''}
        confirmText={t('Delete')}
        destructive
        isLoading={mutation.isPending}
        handleConfirm={() =>
          deleting && mutation.mutate({ token: deleting, action: 'delete' })
        }
      />
    </>
  )
}
