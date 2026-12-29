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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import {
  visibleGroupCategories,
  type GroupCategory,
} from '../lib/group-categories'
import { filterChoiceClassName } from './pricing-filter-section'
import { ProviderIcon } from './provider-icon'

export function PricingGroupOptions(props: {
  groups: string[]
  categories?: GroupCategory[] | null
  ratios?: Record<string, number>
  value: string
  onChange: (group: string) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // A small multiplier must not be rounded to zero by ordinary number formatting.
  const ratioFormat = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        maximumSignificantDigits: 21,
        useGrouping: false,
      }),
    [locale]
  )
  const categories = useMemo(
    () => visibleGroupCategories(props.groups, props.categories),
    [props.groups, props.categories]
  )

  return (
    <div className='space-y-3'>
      {categories.map((category) => (
        <div key={category.name}>
          <h3 className='mb-1.5 flex items-center gap-1.5 text-[0.8125rem] leading-5 font-semibold wrap-anywhere'>
            {(category.icon || !category.name) && (
              <ProviderIcon icon={category.icon} />
            )}
            <span>{category.name || t('Other')}</span>
          </h3>
          <div
            role='group'
            aria-label={category.name || t('Other')}
            className='flex flex-wrap gap-1.5'
          >
            {category.groups.map((name) => {
              const ratio = props.ratios?.[name]
              const multiplier =
                ratio != null && Number.isFinite(ratio)
                  ? `×${ratioFormat.format(ratio)}`
                  : undefined
              return (
                <Button
                  key={name}
                  type='button'
                  size='sm'
                  variant='ghost'
                  aria-pressed={props.value === name}
                  aria-label={multiplier ? `${name} ${multiplier}` : name}
                  onClick={() => props.onChange(name)}
                  title={name}
                  className={cn(
                    filterChoiceClassName,
                    'min-h-11 max-w-full min-w-auto grow basis-[30%] flex-col gap-0.5 px-1 py-1 text-center'
                  )}
                >
                  <span className='my-auto max-w-full truncate tracking-tight'>
                    {name}
                  </span>
                  {multiplier && (
                    <span
                      title={multiplier}
                      className='text-muted-foreground max-w-full truncate text-xs leading-4 font-normal tabular-nums'
                    >
                      {multiplier}
                    </span>
                  )}
                </Button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
