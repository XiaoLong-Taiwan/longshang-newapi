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
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { getPerfMetricsSummary } from '@/features/performance-metrics/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { DEFAULT_PRICING_PAGE_SIZE, DEFAULT_TOKEN_UNIT } from '../constants'
import type { PricingModel, TokenUnit } from '../types'
import { ModelCard } from './model-card'
import type { ModelPerfBadgeData } from './model-perf-badge'

export interface ModelCardGridProps {
  models: PricingModel[]
  onModelClick: (modelName: string) => void
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
  compact?: boolean
  paginationKey?: string
  renderActions?: (model: PricingModel) => React.ReactNode
}

export const ModelCardGrid = memo(function ModelCardGrid(
  props: ModelCardGridProps
) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [previousKey, setPreviousKey] = useState(props.paginationKey)
  const gridRef = useRef<HTMLDivElement>(null)
  const manualPageChange = useRef(false)
  const pageSize = props.compact ? 3 : DEFAULT_PRICING_PAGE_SIZE
  const tokenUnit = props.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const totalPages = Math.max(1, Math.ceil(props.models.length / pageSize))
  const resetPage = previousKey !== props.paginationKey
  const currentPage = resetPage ? 1 : Math.min(page, totalPages)
  if (resetPage) setPreviousKey(props.paginationKey)
  if (page !== currentPage) setPage(currentPage)

  const changePage = (nextPage: number) => {
    if (nextPage < 1 || nextPage > totalPages) return
    manualPageChange.current = true
    setPage(nextPage)
  }

  useLayoutEffect(() => {
    if (!manualPageChange.current) return
    manualPageChange.current = false
    const grid = gridRef.current
    if (!grid) return

    // Respect the fixed header without scrolling down when the first card is visible.
    const { scrollPaddingTop } = getComputedStyle(document.documentElement)
    const visibleTop = Number.parseFloat(scrollPaddingTop) || 0
    if (grid.getBoundingClientRect().top >= visibleTop) return
    grid.focus({ preventScroll: true })
    grid.scrollIntoView({ block: 'start' })
  }, [currentPage])

  const pagedModels = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return props.models.slice(start, start + pageSize)
  }, [currentPage, pageSize, props.models])
  const recentModels = props.compact
    ? []
    : pagedModels.map((model) => model.model_name || '')
  const perfQuery = useQuery({
    queryKey: ['perf-metrics-summary', 24, recentModels],
    queryFn: async () =>
      requireServerSuccess(await getPerfMetricsSummary(24, recentModels)),
    enabled: recentModels.length > 0,
    staleTime: 60 * 1000,
    retry: false,
  })

  const perfMap = useMemo(() => {
    const map = new Map<string, ModelPerfBadgeData>()
    for (const model of perfQuery.data?.data?.models ?? []) {
      map.set(model.model_name, {
        ...model,
        window_start: perfQuery.data?.data.window_start,
        window_end: perfQuery.data?.data.window_end,
      })
    }
    for (const [name, series] of Object.entries(
      perfQuery.data?.data?.recent_success_series ?? {}
    )) {
      map.set(name, {
        avg_latency_ms: Number.NaN,
        avg_tps: Number.NaN,
        success_rate: Number.NaN,
        ...map.get(name),
        recent_success_series: series,
      })
    }
    return map
  }, [perfQuery.data])

  if (props.models.length === 0) {
    return null
  }

  return (
    <div className='@container/model-list flex flex-col gap-4 sm:gap-5'>
      <div
        ref={gridRef}
        role='group'
        aria-label={t('Models')}
        tabIndex={-1}
        className={
          props.compact
            ? 'grid grid-cols-1 gap-3 @5xl/model-list:grid-cols-3'
            : 'grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3'
        }
      >
        {pagedModels.map((model) => (
          <ModelCard
            key={model.id ?? model.model_name}
            model={model}
            compact={props.compact}
            actions={props.renderActions?.(model)}
            tokenUnit={tokenUnit}
            priceRate={props.priceRate}
            usdExchangeRate={props.usdExchangeRate}
            showRechargePrice={props.showRechargePrice}
            selectedGroup={props.selectedGroup}
            perf={perfMap.get(model.model_name || '')}
            onClick={props.onModelClick}
          />
        ))}
      </div>

      {totalPages > 1 && (
        <div className='text-muted-foreground flex flex-col items-center justify-between gap-3 border-t px-4 py-3 text-sm [overflow-anchor:none] @xl/model-list:flex-row'>
          <p aria-live='polite'>
            {t('Page {{current}} of {{total}}', {
              current: currentPage,
              total: totalPages,
            })}
          </p>
          <div className='flex flex-wrap items-center justify-center gap-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => changePage(currentPage - 1)}
              disabled={currentPage <= 1}
              className='gap-1.5'
            >
              <ChevronLeft className='size-4' />
              {t('Previous page')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => changePage(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className='gap-1.5'
            >
              {t('Next page')}
              <ChevronRight className='size-4' />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
})
