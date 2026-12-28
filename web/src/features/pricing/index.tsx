import { useNavigate, useSearch, useRouter } from '@tanstack/react-router'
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
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState as EmptyCatalog } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { Button } from '@/components/ui/button'

import {
  LoadingSkeleton,
  EmptyState,
  SearchBar,
  PricingTable,
  PricingSidebar,
  PricingToolbar,
  ModelCardGrid,
  ModelDetailsDrawer,
} from './components'
import { ModelComparison } from './components/model-comparison'
import { EXCLUDED_GROUPS, VIEW_MODES } from './constants'
import { useFilters } from './hooks/use-filters'
import { usePricingData } from './hooks/use-pricing-data'
import type { CatalogSearch } from './lib/catalog-search'
import { taskLabels } from './lib/catalog-tasks'
import type { PricingModel } from './types'

export function Pricing() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const router = useRouter()
  const { details: selectedModelName, ...catalog } = useSearch({
    from: '/pricing/',
  })

  const {
    models,
    vendors,
    groupRatio,
    usableGroup,
    endpointMap,
    autoGroups,
    modelOrder,
    isLoading,
    hasCatalog,
    refetch,
    priceRate,
    usdExchangeRate,
  } = usePricingData(true, { inlineErrors: true })

  const {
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
    paginationKey,
    hasActiveFilters,
    activeFilterCount,
    availableTags,
    clearFilters,
    clearSearch,
    clearTask,
    clearAll,
  } = useFilters(models || [], modelOrder)

  const handleModelClick = (modelId: string, tab?: CatalogSearch['tab']) => {
    const search = { ...catalog, tab: tab === 'overview' ? undefined : tab }
    void navigate({
      to: '/pricing',
      replace: tab !== undefined,
      resetScroll: false,
      search: { ...search, details: modelId },
      mask: {
        to: '/pricing/$modelId',
        params: { modelId },
        search,
        unmaskOnReload: true,
      },
    })
  }

  const selectedModel = useMemo(
    () =>
      selectedModelName
        ? (models || []).find(
            (model) => model.model_name === selectedModelName
          ) || null
        : null,
    [models, selectedModelName]
  )

  const availableGroups = useMemo(
    () =>
      Object.keys(usableGroup || {}).filter(
        (g) => !EXCLUDED_GROUPS.includes(g)
      ),
    [usableGroup]
  )

  const [comparison, setComparison] = useState<string[]>([])
  const compared = models.filter((model) =>
    comparison.includes(model.model_name)
  )
  const renderActions = (model: PricingModel) => {
    const name = model.model_name
    const selected = comparison.includes(name)
    const label = selected
      ? t('Remove from comparison')
      : t('Add to comparison')
    return (
      <Button
        variant={selected ? 'secondary' : 'outline'}
        size='sm'
        aria-pressed={selected}
        aria-label={`${label} ${name}`}
        disabled={!selected && compared.length >= 3}
        className='h-auto min-h-11 whitespace-normal'
        onClick={(event) => {
          event.stopPropagation()
          const current = compared.map((entry) => entry.model_name)
          setComparison(
            selected ? current.filter((id) => id !== name) : [...current, name]
          )
        }}
      >
        {label}
      </Button>
    )
  }

  const renderPricingContent = () => {
    if (models.length === 0) {
      return <EmptyCatalog title={t('No models available')} />
    }

    if (filteredModels.length === 0) {
      return (
        <EmptyState
          searchQuery={searchInput}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={clearAll}
        />
      )
    }

    if (viewMode === VIEW_MODES.CARD) {
      return (
        <ModelCardGrid
          key={paginationKey}
          models={filteredModels}
          renderActions={renderActions}
          onModelClick={handleModelClick}
          priceRate={priceRate}
          usdExchangeRate={usdExchangeRate}
          tokenUnit={tokenUnit}
          showRechargePrice={showRechargePrice}
          selectedGroup={groupFilter}
        />
      )
    }

    return (
      <PricingTable
        models={filteredModels}
        renderActions={renderActions}
        priceRate={priceRate}
        usdExchangeRate={usdExchangeRate}
        tokenUnit={tokenUnit}
        showRechargePrice={showRechargePrice}
        selectedGroup={groupFilter}
        onModelClick={handleModelClick}
      />
    )
  }

  if (isLoading || !hasCatalog) {
    return (
      <PublicLayout showMainContainer={false}>
        <main className='public-page-frame pt-20 pb-8 sm:pb-10 lg:pt-24'>
          {isLoading ? (
            <LoadingSkeleton viewMode={viewMode} />
          ) : (
            <ErrorState
              title={t('Failed to load models')}
              onRetry={() => void refetch()}
            />
          )}
        </main>
      </PublicLayout>
    )
  }

  return (
    <PublicLayout showMainContainer={false}>
      <div className='relative'>
        <div
          aria-hidden='true'
          className='public-page-glow pointer-events-none absolute inset-x-0 top-0 h-[520px]'
        />
        <PageTransition className='public-page-frame relative pt-20 pb-8 sm:pb-10 lg:pt-24'>
          <header
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            className='mx-auto mb-3 max-w-3xl text-center wrap-anywhere max-lg:px-3 sm:mb-8'
          >
            <h1 className='text-[clamp(2rem,4vw,3rem)] leading-[1.15] font-bold tracking-tight'>
              {t('Model Square')}
            </h1>
            <p className='text-muted-foreground mt-3 text-sm sm:mt-4 sm:text-base'>
              {t('This site currently has {{count}} models enabled', {
                count: models?.length || 0,
              })}
            </p>
            <p className='text-muted-foreground mx-auto mt-2 hidden max-w-2xl text-xs leading-relaxed sm:text-sm md:block'>
              {t(
                'Discover curated AI models, compare pricing and capabilities, and choose the right model for every scenario.'
              )}
            </p>
            <SearchBar
              value={searchInput}
              onChange={setSearchInput}
              onClear={clearSearch}
              placeholder={t(
                'Search model name, provider, endpoint, or tag...'
              )}
              className='mx-auto mt-3 max-w-2xl sm:mt-4'
            />
          </header>

          <div className='grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]'>
            <PricingSidebar
              quotaTypeFilter={quotaTypeFilter}
              endpointTypeFilter={endpointTypeFilter}
              vendorFilter={vendorFilter}
              groupFilter={groupFilter}
              tagFilter={tagFilter}
              onQuotaTypeChange={setQuotaTypeFilter}
              onEndpointTypeChange={setEndpointTypeFilter}
              onVendorChange={setVendorFilter}
              onGroupChange={setGroupFilter}
              onTagChange={setTagFilter}
              vendors={vendors || []}
              groups={availableGroups}
              groupRatios={groupRatio}
              tags={availableTags}
              models={models || []}
              hasActiveFilters={hasActiveFilters}
              onClearFilters={clearFilters}
              className='bg-card border-border/70 hover-scrollbar sticky top-24 hidden max-h-[calc(100dvh-6rem)] self-start overflow-y-auto rounded-xl border p-4 xl:block'
            />

            <main className='min-w-0 space-y-4'>
              <PricingToolbar
                filteredCount={filteredModels.length}
                totalCount={models?.length}
                sortBy={sortBy}
                onSortChange={setSortBy}
                tokenUnit={tokenUnit}
                onTokenUnitChange={setTokenUnit}
                showRechargePrice={showRechargePrice}
                onRechargePriceChange={setShowRechargePrice}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                quotaTypeFilter={quotaTypeFilter}
                endpointTypeFilter={endpointTypeFilter}
                vendorFilter={vendorFilter}
                groupFilter={groupFilter}
                tagFilter={tagFilter}
                onQuotaTypeChange={setQuotaTypeFilter}
                onEndpointTypeChange={setEndpointTypeFilter}
                onVendorChange={setVendorFilter}
                onGroupChange={setGroupFilter}
                onTagChange={setTagFilter}
                vendors={vendors || []}
                groups={availableGroups}
                groupRatios={groupRatio}
                tags={availableTags}
                models={models || []}
                hasActiveFilters={hasActiveFilters}
                activeFilterCount={activeFilterCount}
                onClearFilters={clearFilters}
              />

              {catalog.task && (
                <Button
                  variant='outline'
                  className='min-h-11'
                  onClick={clearTask}
                >
                  {t(taskLabels[catalog.task])} · {t('Clear')}
                </Button>
              )}
              <ModelComparison
                models={compared}
                groups={availableGroups}
                options={{
                  tokenUnit,
                  priceRate,
                  usdExchangeRate,
                  showRechargePrice,
                  selectedGroup: groupFilter,
                }}
                clear={() => setComparison([])}
              />
              {renderPricingContent()}
            </main>
          </div>

          {selectedModel && (
            <ModelDetailsDrawer
              open={Boolean(selectedModel)}
              onOpenChange={(open) => {
                if (open) return
                if (
                  router.history.canGoBack() &&
                  router.state.location.maskedLocation
                ) {
                  return router.history.back()
                }
                void navigate({
                  to: '/pricing',
                  search: { ...catalog, tab: undefined },
                  replace: true,
                  resetScroll: false,
                })
              }}
              tab={catalog.tab ?? 'overview'}
              onTabChange={(tab) =>
                handleModelClick(selectedModel.model_name, tab)
              }
              model={selectedModel}
              groupRatio={groupRatio || {}}
              usableGroup={usableGroup || {}}
              endpointMap={
                (endpointMap as Record<
                  string,
                  { path?: string; method?: string }
                >) || {}
              }
              autoGroups={autoGroups || []}
              priceRate={priceRate ?? 1}
              usdExchangeRate={usdExchangeRate ?? 1}
              tokenUnit={tokenUnit}
              showRechargePrice={showRechargePrice}
            />
          )}
        </PageTransition>
      </div>
    </PublicLayout>
  )
}
