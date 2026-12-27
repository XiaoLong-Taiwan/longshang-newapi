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
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { EmptyState } from '@/features/pricing/components/empty-state'
import { ModelCardGrid } from '@/features/pricing/components/model-card-grid'
import { SearchBar } from '@/features/pricing/components/search-bar'
import { FILTER_ALL } from '@/features/pricing/constants'
import { filterBySearch, filterByVendor } from '@/features/pricing/lib/filters'
import type { PricingModel } from '@/features/pricing/types'
import { getLobeIcon } from '@/lib/lobe-icon'

export function RecommendedModels(props: {
  models: PricingModel[]
  priceRate: number
  usdExchangeRate: number
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [vendor, setVendor] = useState(FILTER_ALL)
  const vendors = useMemo(() => {
    const options = new Map<string, string | undefined>()
    for (const model of props.models) {
      if (model.vendor_name) options.set(model.vendor_name, model.vendor_icon)
    }
    return options
  }, [props.models])
  const activeVendor = vendors.has(vendor) ? vendor : FILTER_ALL
  const query = search.trim()
  const matches = useMemo(
    () => filterBySearch(filterByVendor(props.models, activeVendor), query),
    [props.models, activeVendor, query]
  )

  const openDetails = (modelId: string) => {
    void navigate({ to: '/pricing/$modelId', params: { modelId } })
  }

  return (
    <section className='@container/catalog space-y-4 py-6 sm:py-9'>
      <div className='flex flex-wrap items-center justify-between gap-3 max-lg:px-3 @3xl/catalog:grid @3xl/catalog:grid-cols-[1fr_minmax(15rem,26rem)_auto]'>
        <h2 className='text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] @3xl/catalog:text-3xl'>
          {t('Recommended models')}
        </h2>
        <SearchBar
          value={search}
          onChange={setSearch}
          onClear={() => setSearch('')}
          enableShortcut={false}
          className='order-last min-w-0 basis-full @3xl/catalog:order-none'
        />
        <Button
          variant='outline'
          className='text-primary min-h-10'
          render={<Link to='/pricing' />}
        >
          {t('Model Square')} <ArrowUpRight aria-hidden />
        </Button>
      </div>
      {vendors.size > 0 && (
        <ToggleGroup
          aria-label={t('Providers')}
          variant='outline'
          spacing={2}
          value={[activeVendor]}
          onValueChange={([value]) => setVendor(value ?? FILTER_ALL)}
          className='max-h-24 max-w-full flex-wrap overflow-y-auto p-1 max-lg:px-3'
        >
          {[FILTER_ALL, ...vendors.keys()].map((name) => {
            const label = name === FILTER_ALL ? t('All Vendors') : name
            const icon = vendors.get(name)
            return (
              <ToggleGroupItem
                key={name}
                value={name}
                title={label}
                className='bg-card border-border aria-pressed:border-primary/35 aria-pressed:bg-primary/10 aria-pressed:text-primary h-9 max-w-full gap-1.5'
              >
                {icon && <span aria-hidden>{getLobeIcon(icon, 16)}</span>}
                <span className='truncate'>{label}</span>
              </ToggleGroupItem>
            )
          })}
        </ToggleGroup>
      )}
      {matches.length ? (
        <ModelCardGrid
          key={JSON.stringify([activeVendor, query])}
          compact
          models={matches}
          onModelClick={openDetails}
          priceRate={props.priceRate}
          usdExchangeRate={props.usdExchangeRate}
        />
      ) : (
        <EmptyState
          searchQuery={query}
          hasActiveFilters={activeVendor !== FILTER_ALL}
          onClearFilters={() => {
            setSearch('')
            setVendor(FILTER_ALL)
          }}
        />
      )}
    </section>
  )
}
