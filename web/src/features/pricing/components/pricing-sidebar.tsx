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
import { RotateCcw } from 'lucide-react'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import {
  FILTER_ALL,
  getEndpointTypeLabels,
  getQuotaTypeLabels,
} from '../constants'
import { getModelQuotaType, parseTags } from '../lib/filters'
import type { GroupCategory } from '../lib/group-categories'
import type { PricingModel, PricingVendor } from '../types'
import { FilterSection } from './pricing-filter-section'
import { PricingGroupOptions } from './pricing-group-options'
import { ProviderIcon } from './provider-icon'

export interface PricingSidebarProps {
  quotaTypeFilter: string
  endpointTypeFilter: string
  vendorFilter: string
  groupFilter: string
  tagFilter: string
  onQuotaTypeChange: (value: string) => void
  onEndpointTypeChange: (value: string) => void
  onVendorChange: (value: string) => void
  onGroupChange: (value: string) => void
  onTagChange: (value: string) => void
  vendors: PricingVendor[]
  groups: string[]
  groupCategories?: GroupCategory[] | null
  groupRatios?: Record<string, number>
  tags: string[]
  models: PricingModel[]
  hasActiveFilters: boolean
  onClearFilters: () => void
  embedded?: boolean
  className?: string
}

export function ResetFilters(
  props: Pick<PricingSidebarProps, 'hasActiveFilters' | 'onClearFilters'>
) {
  const { t } = useTranslation()
  return (
    <Button
      type='button'
      variant='ghost'
      size='sm'
      onClick={props.onClearFilters}
      disabled={!props.hasActiveFilters}
      className='text-muted-foreground min-h-9 gap-1.5 px-2 text-xs xl:min-h-7'
    >
      <RotateCcw aria-hidden='true' className='size-3.5' />
      {t('Reset')}
    </Button>
  )
}

export const PricingSidebar = memo(function PricingSidebar(
  props: PricingSidebarProps
) {
  const { t } = useTranslation()
  const counts = useMemo(() => {
    const vendors = new Map<string, number>()
    const tags = new Map<string, number>()
    const endpoints = new Map<string, number>()
    const quotas = { token: 0, request: 0, task: 0 }
    for (const model of props.models) {
      if (model.vendor_name) {
        vendors.set(
          model.vendor_name,
          (vendors.get(model.vendor_name) ?? 0) + 1
        )
      }
      for (const tag of new Set(
        parseTags(model.tags).map((tag) => tag.toLowerCase())
      )) {
        tags.set(tag, (tags.get(tag) ?? 0) + 1)
      }
      for (const endpoint of new Set(model.supported_endpoint_types ?? [])) {
        endpoints.set(endpoint, (endpoints.get(endpoint) ?? 0) + 1)
      }
      const quotaType = getModelQuotaType(model)
      if (quotaType) quotas[quotaType]++
    }
    return { vendors, tags, endpoints, quotas }
  }, [props.models])
  const quotaTypeLabels = getQuotaTypeLabels(t)
  const endpointTypeLabels = getEndpointTypeLabels(t)

  const vendorOptions = props.vendors
    .filter((vendor) => counts.vendors.has(vendor.name))
    .map((vendor) => ({
      value: vendor.name,
      label: vendor.name,
      count: counts.vendors.get(vendor.name) ?? 0,
      icon: <ProviderIcon icon={vendor.icon} vendor={vendor.name} />,
    }))

  const quotaOptions = (['token', 'request', 'task'] as const).map((value) => ({
    value,
    label: quotaTypeLabels[value],
    count: counts.quotas[value],
  }))

  const tagOptions = props.tags.map((tag) => ({
    value: tag,
    label: tag,
    count: counts.tags.get(tag.toLowerCase()) ?? 0,
  }))

  const endpointOptions = Object.entries(endpointTypeLabels)
    .filter(
      ([value]) =>
        value !== FILTER_ALL &&
        (counts.endpoints.has(value) || props.endpointTypeFilter === value)
    )
    .map(([value, label]) => ({
      value,
      label,
      count: counts.endpoints.get(value) ?? 0,
    }))

  return (
    <aside
      className={cn(
        'bg-card border-border/70 min-w-0 rounded-xl border px-3.5',
        props.className
      )}
    >
      {!props.embedded && (
        <div className='bg-card sticky top-0 z-10 flex items-center justify-between gap-2 py-3'>
          <h2 className='text-sm font-bold wrap-anywhere'>
            {t('Provider filters')}
          </h2>
          <ResetFilters
            hasActiveFilters={props.hasActiveFilters}
            onClearFilters={props.onClearFilters}
          />
        </div>
      )}

      {(props.groups.length > 0 || props.groupFilter !== FILTER_ALL) && (
        <FilterSection
          title={t('Groups')}
          allLabel={t('All Groups')}
          value={props.groupFilter}
          onChange={props.onGroupChange}
        >
          <PricingGroupOptions
            groups={props.groups}
            categories={props.groupCategories}
            ratios={props.groupRatios}
            value={props.groupFilter}
            onChange={props.onGroupChange}
          />
        </FilterSection>
      )}
      <FilterSection
        title={t('Providers')}
        allLabel={t('All Vendors')}
        total={props.models.length}
        value={props.vendorFilter}
        options={vendorOptions}
        onChange={props.onVendorChange}
      />
      <FilterSection
        title={t('Model Tags')}
        allLabel={t('All Tags')}
        total={props.models.length}
        value={props.tagFilter}
        options={tagOptions}
        onChange={props.onTagChange}
        showAllLabel={t('Show all tags')}
      />
      <FilterSection
        title={t('Pricing Type')}
        allLabel={quotaTypeLabels.all}
        total={props.models.length}
        value={props.quotaTypeFilter}
        options={quotaOptions}
        onChange={props.onQuotaTypeChange}
      />
      <FilterSection
        title={t('Endpoint Type')}
        allLabel={endpointTypeLabels.all}
        total={props.models.length}
        value={props.endpointTypeFilter}
        options={endpointOptions}
        onChange={props.onEndpointTypeChange}
      />
    </aside>
  )
})
