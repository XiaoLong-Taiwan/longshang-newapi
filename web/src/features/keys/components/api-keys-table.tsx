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
import { getRouteApi } from '@tanstack/react-router'
import { flexRender, type Row } from '@tanstack/react-table'
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DISABLED_ROW_DESKTOP,
  DISABLED_ROW_MOBILE,
  DataTablePage,
  MobileCardList,
  useDataTable,
} from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useTableUrlState } from '@/hooks/use-table-url-state'
import { COMPACT_CONTROLS_QUERY } from '@/lib/breakpoints'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getApiKeys, searchApiKeys } from '../api'
import {
  API_KEY_STATUS,
  API_KEY_STATUS_OPTIONS,
  API_KEY_STATUSES,
  ERROR_MESSAGES,
} from '../constants'
import type { ApiKey } from '../types'
import { ApiKeyQuotaCell } from './api-key-quota-cell'
import { ApiKeyActivityCell } from './api-key-timestamp-cell'
import {
  ApiKeyCell,
  ModelLimitsCell,
  IpRestrictionsCell,
} from './api-keys-cells'
import { useApiKeysColumns } from './api-keys-columns'
import { useApiKeys } from './api-keys-provider'
import { DataTableBulkActions } from './data-table-bulk-actions'
import { DataTableRowActions } from './data-table-row-actions'

const route = getRouteApi('/_authenticated/keys/')
const API_KEYS_COLUMN_VISIBILITY_STORAGE_KEY = 'api-keys:column-visibility'

function isDisabledApiKeyRow(apiKey: ApiKey) {
  return apiKey.status !== API_KEY_STATUS.ENABLED
}

function ApiKeyMobileDetails({ row, now }: { row: Row<ApiKey>; now: number }) {
  const { t } = useTranslation()
  const apiKey = row.original
  const cells = row.getAllCells()
  const groupCell = cells.find((cell) => cell.column.id === 'group')
  const expiryCell = cells.find((cell) => cell.column.id === 'expired_time')

  return (
    <div className='flex min-w-0 flex-col gap-2 text-xs leading-4'>
      <div className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
        <ApiKeyCell apiKey={apiKey} />
        <DataTableRowActions row={row} />
      </div>

      {groupCell &&
        flexRender(groupCell.column.columnDef.cell, groupCell.getContext())}
      <ApiKeyQuotaCell apiKey={apiKey} now={now} variant='card' />

      <div className='flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 wrap-anywhere'>
        <ModelLimitsCell apiKey={apiKey} detailsTrigger='click' />
        <IpRestrictionsCell apiKey={apiKey} detailsTrigger='click' />
      </div>

      <div className='border-border/70 grid grid-cols-3 items-start gap-x-3 border-t pt-2 wrap-anywhere [&_time]:whitespace-normal'>
        <div className='col-span-2 min-w-0'>
          <ApiKeyActivityCell apiKey={apiKey} now={now} layout='columns' />
        </div>
        <div className='flex min-w-0 flex-col gap-1 [&_[data-slot=status-badge]]:text-xs [&_[data-slot=status-badge]]:font-normal'>
          <div className='text-muted-foreground'>{t('Expires')}</div>
          {expiryCell &&
            flexRender(
              expiryCell.column.columnDef.cell,
              expiryCell.getContext()
            )}
        </div>
      </div>
    </div>
  )
}

export function ApiKeysTable() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  return <AccountKeysTable key={userId} userId={userId} />
}

function AccountKeysTable({ userId }: { userId?: number }) {
  const { t } = useTranslation()
  const { refreshTrigger } = useApiKeys()
  const isMobile = useMediaQuery(COMPACT_CONTROLS_QUERY)
  const [now, setNow] = useState(() => Date.now())
  const columns = useApiKeysColumns(now)
  const search = route.useSearch()
  const navigate = route.useNavigate()

  useEffect(() => {
    // Older bookmarks can still contain credentials. Replace the history
    // entry before later pagination and filter changes can copy them.
    if ('token' in search) {
      const { token: _token, ...safeSearch } = search
      void navigate({ search: safeSearch, replace: true })
    }
  }, [navigate, search])

  const {
    columnFilters,
    onColumnFiltersChange,
    pagination,
    onPaginationChange,
    ensurePageInRange,
  } = useTableUrlState({
    search,
    navigate,
    pagination: { defaultPage: 1, defaultPageSize: 20 },
    globalFilter: { enabled: false },
    columnFilters: [{ columnId: 'status', searchKey: 'status', type: 'array' }],
  })

  const statusFilter = search.status?.[0]
  // Old name bookmarks still work on Back/Forward. New searches stay in
  // memory, with an opaque revision instead of the value in Query's cache.
  const instanceId = useId()
  const bookmark = search.filter ?? ''
  const [filter, setFilter] = useState({ bookmark, value: '', revision: 0 })
  if (filter.bookmark !== bookmark) {
    setFilter({ ...filter, bookmark, revision: filter.revision + 1 })
  }
  const globalFilter = bookmark || filter.value
  const query = globalFilter.trim()
  const shouldSearch = Boolean(query || statusFilter)
  const emptyDescription = shouldSearch
    ? t('Try adjusting your search')
    : t('No API keys available. Create your first API key to get started.')

  // eslint-disable-next-line @tanstack/query/exhaustive-deps
  const { data, dataUpdatedAt, isLoading, isFetching, isError, refetch } =
    useQuery({
      queryKey: [
        'keys',
        userId,
        pagination.pageIndex + 1,
        pagination.pageSize,
        statusFilter,
        query ? [instanceId, filter.revision] : null,
        refreshTrigger,
      ],
      queryFn: async () => {
        const result = shouldSearch
          ? await searchApiKeys({
              query,
              status: statusFilter,
              p: pagination.pageIndex + 1,
              size: pagination.pageSize,
            })
          : await getApiKeys({
              p: pagination.pageIndex + 1,
              size: pagination.pageSize,
            })

        if (!result.success) {
          throw createServerError(
            result,
            t(
              shouldSearch
                ? ERROR_MESSAGES.SEARCH_FAILED
                : ERROR_MESSAGES.LOAD_FAILED
            )
          )
        }

        return {
          items: result.data?.items || [],
          total: result.data?.total || 0,
        }
      },
      gcTime: query ? 0 : undefined,
      meta: { errorToast: false, errorRedirect: false },
    })

  useEffect(() => {
    // Update relative times periodically, but change availability at the
    // actual deadline. A filtered list needs new server totals at that point.
    let nextExpiry = Infinity
    for (const item of data?.items ?? []) {
      const deadline = item.expired_time * 1000
      if (item.status === API_KEY_STATUS.ENABLED && deadline > now) {
        nextExpiry = Math.min(nextExpiry, deadline)
      }
    }
    const timer = window.setTimeout(
      () => {
        const current = Date.now()
        setNow(current)
        if (current >= nextExpiry && statusFilter) void refetch()
      },
      Math.max(0, Math.min(now + 30_000, nextExpiry) - Date.now())
    )
    return () => window.clearTimeout(timer)
  }, [data?.items, now, refetch, statusFilter])

  const apiKeys = useMemo(
    () =>
      (data?.items ?? []).map((item) => {
        if (item.status !== API_KEY_STATUS.ENABLED) return item
        if (item.expired_time !== -1 && item.expired_time * 1000 <= now) {
          return { ...item, status: API_KEY_STATUS.EXPIRED }
        }
        if (!item.unlimited_quota && item.remain_quota <= 0) {
          return { ...item, status: API_KEY_STATUS.EXHAUSTED }
        }
        return item
      }),
    [data?.items, now]
  )

  const { table } = useDataTable({
    data: apiKeys,
    columns,
    enableRowSelection: true,
    getRowId: (key) => String(key.id),
    columnFilters,
    columnVisibilityStorageKey: API_KEYS_COLUMN_VISIBILITY_STORAGE_KEY,
    globalFilter,
    pagination,
    onPaginationChange,
    onGlobalFilterChange: (updater) => {
      const value =
        typeof updater === 'function' ? updater(globalFilter) : updater
      setFilter((prev) => ({ ...prev, value, revision: prev.revision + 1 }))
      if (bookmark || pagination.pageIndex > 0) {
        void navigate({
          search: (prev) => ({ ...prev, filter: undefined, page: undefined }),
        })
      }
    },
    onColumnFiltersChange,
    manualPagination: true,
    manualFiltering: true,
    totalCount: data?.total || 0,
    ensurePageInRange,
  })

  useEffect(() => {
    table.resetRowSelection()
  }, [
    table,
    userId,
    pagination.pageIndex,
    pagination.pageSize,
    globalFilter,
    statusFilter,
  ])

  const columnVisibility = table.getState().columnVisibility
  useEffect(() => {
    // Restore the dates hidden by the previous default when adopting the combined time column.
    if (
      columnVisibility.activity_time === undefined &&
      columnVisibility.created_time === false &&
      columnVisibility.accessed_time === false &&
      columnVisibility.expired_time === false
    ) {
      table.setColumnVisibility((previous) => ({
        ...previous,
        activity_time: true,
        expired_time: true,
      }))
    }
  }, [columnVisibility, table])

  if (isError && !data) {
    return (
      <ErrorState
        title={t(
          shouldSearch
            ? ERROR_MESSAGES.SEARCH_FAILED
            : ERROR_MESSAGES.LOAD_FAILED
        )}
        onRetry={() => void refetch()}
        action={
          shouldSearch && (
            <Button
              variant='outline'
              onClick={() => {
                table.resetColumnFilters()
                table.setGlobalFilter('')
              }}
            >
              {t('Clear filters')}
            </Button>
          )
        }
      />
    )
  }

  return (
    <DataTablePage
      className='gap-2.5 sm:gap-4'
      tableClassName='bg-card rounded-xl border-border/80 shadow-[var(--surface-shadow)]'
      table={table}
      columns={columns}
      isLoading={isLoading}
      isFetching={isFetching}
      refreshError={
        isError && data
          ? { updatedAt: dataUpdatedAt, retry: () => void refetch() }
          : undefined
      }
      emptyTitle={
        shouldSearch ? t('No matching results') : t('No API Keys Found')
      }
      emptyAction={
        shouldSearch ? (
          <Button
            variant='outline'
            onClick={() => {
              table.resetColumnFilters()
              table.setGlobalFilter('')
            }}
          >
            {t('Clear filters')}
          </Button>
        ) : undefined
      }
      emptyDescription={emptyDescription}
      skeletonKeyPrefix='api-keys-skeleton'
      applyHeaderSize
      toolbarProps={{
        collapsibleOnMobile: 'collapsed',
        className: cn(
          'bg-card rounded-xl border border-border/70 p-2 sm:p-4',
          isMobile &&
            'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 [&>input]:h-9 [&>[data-slot=collapsible-content]]:col-span-full'
        ),
        searchPlaceholder: t('Filter by name, ID, or key...'),
        searchDebounceMs: 500,
        maskSearchValue: (value) =>
          /^(?:sk-|[a-zA-Z0-9]{48,}$)/i.test(value.trim()),
        hideViewOptions: isMobile,
        filters: [
          {
            columnId: 'status',
            title: t('Status'),
            options: API_KEY_STATUS_OPTIONS,
            singleSelect: true,
          },
        ],
      }}
      showMobileBulkActions
      mobile={
        <MobileCardList
          table={table}
          enableRowSelection
          isLoading={isLoading}
          emptyTitle={
            shouldSearch ? t('No matching results') : t('No API Keys Found')
          }
          emptyDescription={emptyDescription}
          className='flex min-w-0 flex-col gap-2.5 divide-y-0 overflow-visible rounded-none border-0'
          getRowClassName={(row) =>
            cn(
              'border-border/60 bg-card flex min-w-0 flex-col gap-2 rounded-xl border p-3 shadow-[var(--surface-shadow)]',
              row.getIsSelected() && 'ring-primary ring-1',
              isDisabledApiKeyRow(row.original) && DISABLED_ROW_MOBILE
            )
          }
          renderRowContent={(row) => {
            const status = API_KEY_STATUSES[row.original.status]
            return (
              <div className='flex min-h-7 min-w-0 items-start justify-between gap-2'>
                <span className='min-w-0 py-1 text-sm leading-5 font-semibold wrap-anywhere'>
                  {row.original.name}
                </span>
                {status && (
                  <StatusBadge
                    label={t(status.label)}
                    variant={status.variant}
                    copyable={false}
                    className='mt-1 max-w-[45%] shrink-0 px-0 text-xs font-normal'
                  />
                )}
              </div>
            )
          }}
          renderRowDetails={(row) => (
            <ApiKeyMobileDetails row={row} now={now} />
          )}
        />
      }
      getRowClassName={(row) =>
        isDisabledApiKeyRow(row.original) ? DISABLED_ROW_DESKTOP : undefined
      }
      bulkActions={<DataTableBulkActions table={table} />}
    />
  )
}
