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
import i18next from 'i18next'
import { useState, useCallback } from 'react'
import { toast } from 'sonner'

import { useIsAdmin } from '@/hooks/use-admin'
import { useDebounce } from '@/hooks/use-debounce'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  getUserBillingHistory,
  getAllBillingHistory,
  completeOrder,
  isApiSuccess,
} from '../api'

// ============================================================================
// Billing History Hook
// ============================================================================

interface UseBillingHistoryOptions {
  initialKeyword?: string
  tradeNo?: string
  /** Initial page number */
  initialPage?: number
  /** Initial page size */
  initialPageSize?: number
}

export function useBillingHistory(options: UseBillingHistoryOptions = {}) {
  const { initialPage = 1, initialPageSize = 10 } = options
  const isAdmin = useIsAdmin()
  const userID = useAuthStore((state) => state.auth.user?.id)

  const linkedOrder = isAdmin ? options.tradeNo : undefined
  const [page, setPage] = useState(initialPage)
  const [pageSize, setPageSize] = useState(initialPageSize)
  const [keyword, setKeyword] = useState(options.initialKeyword ?? '')
  const [statusFilter, setStatusFilter] = useState('')
  const [provider, setProvider] = useState('')
  const debouncedKeyword = useDebounce(keyword)
  const debouncedProvider = useDebounce(provider.trim())
  const [completing, setCompleting] = useState(false)

  // Overdue is a subset of pending orders, never an independent status.
  const stale = statusFilter === 'overdue'
  const status = stale ? 'pending' : statusFilter
  const editing =
    !linkedOrder &&
    (keyword !== debouncedKeyword || provider.trim() !== debouncedProvider)
  const filters = linkedOrder
    ? { tradeNo: linkedOrder }
    : { keyword: debouncedKeyword, status, provider: debouncedProvider, stale }
  const currentPage = linkedOrder ? 1 : page
  const history = useQuery({
    queryKey: [
      'billing-history',
      userID,
      isAdmin,
      linkedOrder,
      pageSize,
      currentPage,
      filters,
    ],
    enabled: !editing,
    meta: { errorToast: false, errorRedirect: false },
    staleTime: 0,
    placeholderData: (previous, query) => {
      // Never show another user's orders or a webhook detail as search results.
      if (
        !linkedOrder &&
        query &&
        query.queryKey[1] === userID &&
        query.queryKey[2] === isAdmin &&
        !query.queryKey[3]
      ) {
        return previous
      }
      return undefined
    },
    queryFn: async () => {
      const response = isAdmin
        ? await getAllBillingHistory(currentPage, pageSize, filters)
        : await getUserBillingHistory(page, pageSize, debouncedKeyword)
      return requireServerSuccess(response).data
    },
  })
  // Completing the last matching order may remove the current page.
  if (
    !linkedOrder &&
    !history.isFetching &&
    !history.isPlaceholderData &&
    history.isSuccess &&
    history.data
  ) {
    const lastPage = Math.max(1, Math.ceil(history.data.total / pageSize))
    if (page > lastPage) setPage(lastPage)
  }
  const fetchBillingHistory = history.refetch

  /**
   * Complete a pending order (admin only)
   */
  const handleCompleteOrder = useCallback(
    async (tradeNo: string) => {
      if (!isAdmin) {
        toast.error(i18next.t('Admin access required'))
        return false
      }

      setCompleting(true)
      try {
        const response = await completeOrder({ trade_no: tradeNo })
        if (isApiSuccess(response)) {
          toast.success(i18next.t('Order completed successfully'))
          // Refresh the list
          await fetchBillingHistory()
          return true
        } else {
          handleServerError(response, i18next.t('Failed to complete order'))
          return false
        }
      } catch (error) {
        handleServerError(error, i18next.t('Failed to complete order'))
        return false
      } finally {
        setCompleting(false)
      }
    },
    [isAdmin, fetchBillingHistory]
  )

  /**
   * Change page
   */
  const handlePageChange = useCallback((newPage: number) => {
    setPage(newPage)
  }, [])

  /**
   * Change page size
   */
  const handlePageSizeChange = useCallback((newPageSize: number) => {
    setPageSize(newPageSize)
    setPage(1) // Reset to first page when changing page size
  }, [])

  /**
   * Search by keyword
   */
  const handleSearch = useCallback((newKeyword: string) => {
    setKeyword(newKeyword)
    setPage(1) // Reset to first page when searching
  }, [])

  return {
    records: history.data?.items ?? [],
    total: history.data?.total ?? 0,
    page,
    pageSize,
    keyword,
    status,
    provider,
    stale,
    changeStatus: (nextStatus: string) => {
      setStatusFilter(nextStatus)
      setPage(1)
    },
    changeProvider: (nextProvider: string) => {
      setProvider(nextProvider)
      setPage(1)
    },
    hasFilters: Boolean(keyword || status || provider.trim()),
    clearFilters: () => {
      setKeyword('')
      setProvider('')
      setStatusFilter('')
      setPage(1)
    },
    loading: history.isPending,
    updating: editing || history.isFetching || history.isPlaceholderData,
    error: history.error,
    completing,
    isAdmin,
    handlePageChange,
    handlePageSizeChange,
    handleSearch,
    handleCompleteOrder,
    refresh: fetchBillingHistory,
  }
}
