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
import { KeyRound, X } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DISABLED_ROW_DESKTOP,
  DISABLED_ROW_MOBILE,
  DataTablePage,
  MobileCardList,
  useDataTable,
  useTableSearch,
} from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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

function ApiKeyMobileContent({ row, now }: { row: Row<ApiKey>; now: number }) {
  const { t } = useTranslation()
  const apiKey = row.original
  const statusConfig = API_KEY_STATUSES[apiKey.status]
  const groupCell = row.getAllCells().find((cell) => cell.column.id === 'group')
  const expiryCell = row
    .getAllCells()
    .find((cell) => cell.column.id === 'expired_time')

  return (
    <div className='min-w-0 space-y-3 text-xs leading-4'>
      <div className='flex min-w-0 items-start justify-between gap-3'>
        <div className='min-w-0 text-sm leading-6 font-semibold break-words'>
          {apiKey.name}
        </div>
        {statusConfig && (
          <StatusBadge
            label={t(statusConfig.label)}
            variant={statusConfig.variant}
            copyable={false}
            className='shrink-0 px-0 text-xs font-normal'
          />
        )}
      </div>
      <div className='flex min-w-0 items-center justify-between gap-2'>
        <div className='min-w-0 flex-1 [&_button:first-child]:max-w-full [&_button:first-child]:truncate [&_button:first-child]:px-0'>
          <ApiKeyCell apiKey={apiKey} />
        </div>
        <DataTableRowActions row={row} />
      </div>

      <div className='min-w-0 space-y-3 py-1'>
        <div className='min-w-0'>
          {groupCell &&
            flexRender(groupCell.column.columnDef.cell, groupCell.getContext())}
        </div>
        <ApiKeyQuotaCell apiKey={apiKey} now={now} variant='card' />
      </div>

      <div className='flex flex-wrap items-center gap-x-5 gap-y-1'>
        <ModelLimitsCell apiKey={apiKey} detailsTrigger='click' />
        <IpRestrictionsCell apiKey={apiKey} detailsTrigger='click' />
      </div>

      <div className='border-border/70 grid grid-cols-1 items-start gap-3 border-t pt-3 min-[400px]:grid-cols-3'>
        <div className='min-w-0 min-[400px]:col-span-2'>
          <ApiKeyActivityCell apiKey={apiKey} now={now} layout='columns' />
        </div>
        <div className='min-w-0 space-y-1 [&_[data-slot=status-badge]]:text-xs [&_[data-slot=status-badge]]:font-normal'>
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
  const [searchByKey, setSearchByKey] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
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
    globalFilter,
    onGlobalFilterChange,
    columnFilters,
    onColumnFiltersChange,
    pagination,
    onPaginationChange,
    ensurePageInRange,
  } = useTableUrlState({
    search,
    navigate,
    pagination: { defaultPage: 1, defaultPageSize: 20 },
    globalFilter: { enabled: true, key: 'filter' },
    columnFilters: [{ columnId: 'status', searchKey: 'status', type: 'array' }],
  })

  const statusFilter = search.status?.[0]
  // A revision identifies each private search without putting the credential
  // in the router, browser storage, or React Query's cache keys.
  const instanceId = useId()
  const [tokenFilter, setTokenFilter] = useState({ value: '', revision: 0 })
  const tokenSearch = useTableSearch(
    tokenFilter.value,
    (value) => {
      setTokenFilter((prev) => ({
        value: value.trim(),
        revision: prev.revision + 1,
      }))
      if (pagination.pageIndex > 0) {
        onPaginationChange({ ...pagination, pageIndex: 0 })
      }
    },
    500
  )
  const hasTokenSearch = Boolean(tokenSearch.inputValue || tokenFilter.value)
  const resetTokenSearch = () => {
    tokenSearch.resetInput()
    setTokenFilter((prev) => ({ value: '', revision: prev.revision + 1 }))
  }
  const shouldSearch = Boolean(
    globalFilter?.trim() || tokenFilter.value || statusFilter
  )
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
        globalFilter,
        statusFilter,
        tokenFilter.value ? [instanceId, tokenFilter.revision] : null,
        refreshTrigger,
      ],
      queryFn: async () => {
        const result = shouldSearch
          ? await searchApiKeys({
              keyword: globalFilter,
              token: tokenFilter.value,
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
      gcTime: tokenFilter.value ? 0 : undefined,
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
    onGlobalFilterChange,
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
    tokenFilter.revision,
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
                resetTokenSearch()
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
      className='gap-4 sm:gap-4'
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
              resetTokenSearch()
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
        className: 'bg-card rounded-xl border border-border/70 p-3 sm:p-4',
        searchPlaceholder: t('Filter by name...'),
        searchDebounceMs: 500,
        hideViewOptions: isMobile,
        hasAdditionalFilters: hasTokenSearch,
        onReset: resetTokenSearch,
        additionalSearch: (
          <>
            <Button
              type='button'
              variant='outline'
              aria-expanded={searchByKey}
              className='h-auto min-h-8 max-w-full whitespace-normal'
              onClick={() => {
                if (searchByKey && hasTokenSearch) setConfirmClear(true)
                else setSearchByKey(!searchByKey)
              }}
            >
              <KeyRound aria-hidden='true' />
              {t('Search by API key')}
              {!!tokenFilter.value && (
                <span className='text-primary text-xs'>{t('Active')}</span>
              )}
            </Button>
            {searchByKey && (
              <div className='relative w-full sm:w-auto'>
                <Input
                  type='password'
                  autoCapitalize='none'
                  data-1p-ignore
                  data-lpignore='true'
                  placeholder={t('Filter by API key...')}
                  aria-label={t('Filter by API key...')}
                  autoComplete='off'
                  spellCheck={false}
                  value={tokenSearch.inputValue}
                  onChange={tokenSearch.onChange}
                  onCompositionStart={tokenSearch.onCompositionStart}
                  onCompositionEnd={tokenSearch.onCompositionEnd}
                  className='w-full pe-9 sm:w-[200px] lg:w-[240px]'
                />
                {hasTokenSearch && (
                  <Button
                    type='button'
                    size='icon'
                    variant='ghost'
                    className='absolute end-0 top-1/2 -translate-y-1/2'
                    aria-label={t('Clear API key search')}
                    onClick={resetTokenSearch}
                  >
                    <X aria-hidden='true' />
                  </Button>
                )}
              </div>
            )}
            <ConfirmDialog
              open={confirmClear}
              onOpenChange={setConfirmClear}
              title={t('Clear API key search')}
              desc={t(
                'Closing this filter clears the API key and its search results.'
              )}
              confirmText={t('Clear')}
              handleConfirm={() => {
                resetTokenSearch()
                setSearchByKey(false)
                setConfirmClear(false)
              }}
            />
          </>
        ),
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
          className='min-w-0 space-y-3 divide-y-0 overflow-visible rounded-none border-0'
          getRowClassName={(row) =>
            cn(
              'border-border/60 bg-card min-w-0 rounded-xl border p-4 shadow-[var(--surface-shadow)] sm:p-5',
              row.getIsSelected() && 'ring-primary ring-1',
              isDisabledApiKeyRow(row.original) && DISABLED_ROW_MOBILE
            )
          }
          renderRowContent={(row) => (
            <ApiKeyMobileContent row={row} now={now} />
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
