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
import { useSearch, useNavigate, useLocation } from '@tanstack/react-router'
import { useMemo, useCallback, useState, useEffect } from 'react'

import {
  FILTER_ALL,
  SORT_OPTIONS,
  QUOTA_TYPES,
  ENDPOINT_TYPES,
  DEFAULT_TOKEN_UNIT,
  VIEW_MODES,
  type ViewMode,
} from '../constants'
import { publicCatalogSearch, type CatalogSearch } from '../lib/catalog-search'
import { filterByTask } from '../lib/catalog-tasks'
import { filterAndSortModels, extractAllTags } from '../lib/filters'
import type { ModelOrder, PricingModel, TokenUnit } from '../types'

function normalizeViewMode(value: unknown): ViewMode {
  if (value === VIEW_MODES.TABLE) {
    return VIEW_MODES.TABLE
  }
  return VIEW_MODES.CARD
}

export function useFilters(models: PricingModel[], modelOrder?: ModelOrder) {
  const navigate = useNavigate({ from: '/pricing/' })
  const filterState = useSearch({ from: '/pricing/' })
  // A replacement gets a new router key. Carry only the input identity so
  // private drafts stay local even when clearing a previous public search.
  const key = useLocation({
    select: ({ state }) => state.catalogInputKey ?? state.key,
  })
  const [pending, setPending] = useState<{ value: string; key?: string }>()
  const [composing, setComposing] = useState(false)
  const draft = pending && pending.key === key ? pending.value : undefined
  const searchInput = draft ?? filterState.search ?? ''
  const debouncedSearchInput = searchInput.trim()
  const setSearchInput = useCallback(
    (value: string) => setPending({ key, value }),
    [key]
  )

  const updateFilters = useCallback(
    (updates: Partial<CatalogSearch>, replace = false) => {
      void navigate({
        to: '/pricing',
        replace,
        resetScroll: false,
        state: replace ? { catalogInputKey: key } : undefined,
        search: (prev) => ({ ...prev, ...updates }),
      })
    },
    [navigate, key]
  )

  useEffect(() => {
    if (composing || draft === undefined || filterState.details) return
    const search = publicCatalogSearch(draft, models)
    if (search === filterState.search) return
    const timer = window.setTimeout(() => updateFilters({ search }, true), 250)
    return () => window.clearTimeout(timer)
  }, [
    composing,
    draft,
    models,
    filterState.search,
    filterState.details,
    updateFilters,
  ])

  const sortBy = filterState.sort || SORT_OPTIONS.RECOMMENDED
  const vendorFilter = filterState.vendor || FILTER_ALL
  const groupFilter = filterState.group || FILTER_ALL
  const quotaTypeFilter = filterState.quotaType || QUOTA_TYPES.ALL
  const endpointTypeFilter = filterState.endpointType || ENDPOINT_TYPES.ALL
  const tagFilter = filterState.tag || FILTER_ALL
  const tokenUnit: TokenUnit =
    filterState.tokenUnit === 'K' ? 'K' : DEFAULT_TOKEN_UNIT
  const viewMode = normalizeViewMode(filterState.view)
  const showRechargePrice = filterState.rechargePrice === true

  const setSortBy = useCallback(
    (v: string) =>
      updateFilters({ sort: v === SORT_OPTIONS.RECOMMENDED ? undefined : v }),
    [updateFilters]
  )
  const setVendorFilter = useCallback(
    (v: string) => updateFilters({ vendor: v === FILTER_ALL ? undefined : v }),
    [updateFilters]
  )
  const setGroupFilter = useCallback(
    (v: string) => updateFilters({ group: v === FILTER_ALL ? undefined : v }),
    [updateFilters]
  )
  const setQuotaTypeFilter = useCallback(
    (v: string) =>
      updateFilters({ quotaType: v === QUOTA_TYPES.ALL ? undefined : v }),
    [updateFilters]
  )
  const setEndpointTypeFilter = useCallback(
    (v: string) =>
      updateFilters({
        endpointType: v === ENDPOINT_TYPES.ALL ? undefined : v,
      }),
    [updateFilters]
  )
  const setTagFilter = useCallback(
    (v: string) => updateFilters({ tag: v === FILTER_ALL ? undefined : v }),
    [updateFilters]
  )
  const setTokenUnit = useCallback(
    (v: TokenUnit) =>
      updateFilters({ tokenUnit: v === DEFAULT_TOKEN_UNIT ? undefined : v }),
    [updateFilters]
  )
  const setViewMode = useCallback(
    (v: ViewMode) =>
      updateFilters({ view: v === VIEW_MODES.CARD ? undefined : v }),
    [updateFilters]
  )
  const setShowRechargePrice = useCallback(
    (v: boolean) => updateFilters({ rechargePrice: v || undefined }),
    [updateFilters]
  )

  const task = filterState.task
  const availableTags = useMemo(() => {
    if (!models || models.length === 0) return []
    return extractAllTags(models)
  }, [models])

  const filteredModels = useMemo(() => {
    if (!models || models.length === 0) return []

    return filterAndSortModels(filterByTask(models, task), {
      search: debouncedSearchInput,
      vendor: vendorFilter,
      group: groupFilter,
      quotaType: quotaTypeFilter,
      endpointType: endpointTypeFilter,
      tag: tagFilter,
      sortBy,
      modelOrder,
    })
  }, [
    models,
    modelOrder,
    task,
    debouncedSearchInput,
    vendorFilter,
    groupFilter,
    quotaTypeFilter,
    endpointTypeFilter,
    tagFilter,
    sortBy,
  ])

  const hasActiveFilters = useMemo(
    () =>
      Boolean(task) ||
      vendorFilter !== FILTER_ALL ||
      groupFilter !== FILTER_ALL ||
      quotaTypeFilter !== QUOTA_TYPES.ALL ||
      endpointTypeFilter !== ENDPOINT_TYPES.ALL ||
      tagFilter !== FILTER_ALL,
    [
      task,
      vendorFilter,
      groupFilter,
      quotaTypeFilter,
      endpointTypeFilter,
      tagFilter,
    ]
  )

  const activeFilterCount = useMemo(
    () =>
      (task ? 1 : 0) +
      (vendorFilter !== FILTER_ALL ? 1 : 0) +
      (groupFilter !== FILTER_ALL ? 1 : 0) +
      (quotaTypeFilter !== QUOTA_TYPES.ALL ? 1 : 0) +
      (endpointTypeFilter !== ENDPOINT_TYPES.ALL ? 1 : 0) +
      (tagFilter !== FILTER_ALL ? 1 : 0),
    [
      task,
      vendorFilter,
      groupFilter,
      quotaTypeFilter,
      endpointTypeFilter,
      tagFilter,
    ]
  )

  const clearFilters = useCallback(
    (all = false) => {
      if (all) setPending(undefined)
      updateFilters({
        ...(all ? { search: undefined } : {}),
        task: undefined,
        vendor: undefined,
        group: undefined,
        quotaType: undefined,
        endpointType: undefined,
        tag: undefined,
      })
    },
    [updateFilters]
  )

  const clearSearch = useCallback(() => {
    setPending(undefined)
    updateFilters({ search: undefined }, true)
  }, [updateFilters])

  return {
    searchInput,
    setComposing,
    sortBy,
    vendorFilter,
    groupFilter,
    quotaTypeFilter,
    endpointTypeFilter,
    tagFilter,
    tokenUnit,
    viewMode,
    showRechargePrice,
    setSearchInput,
    setSortBy,
    setVendorFilter,
    setGroupFilter,
    setQuotaTypeFilter,
    setEndpointTypeFilter,
    setTagFilter,
    setTokenUnit,
    setViewMode,
    setShowRechargePrice,
    filteredModels,
    clearTask: () => updateFilters({ task: undefined }),
    paginationKey: JSON.stringify([
      task,
      debouncedSearchInput,
      sortBy,
      vendorFilter,
      groupFilter,
      quotaTypeFilter,
      endpointTypeFilter,
      tagFilter,
    ]),
    hasActiveFilters,
    activeFilterCount,
    availableTags,
    clearFilters: () => clearFilters(),
    clearAll: () => clearFilters(true),
    clearSearch,
  }
}
