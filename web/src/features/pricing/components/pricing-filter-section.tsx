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
import { Check, ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { FILTER_ALL, MAX_FILTER_ITEMS } from '../constants'

type FilterOption = {
  value: string
  label: string
  count: number
  icon?: ReactNode
}

type FilterSectionProps = {
  title: string
  allLabel: string
  total?: number
  value: string
  onChange: (value: string) => void
  options?: FilterOption[]
  showAllLabel?: string
  children?: ReactNode
}

export const filterChoiceClassName =
  'bg-muted/75 hover:bg-accent h-auto min-w-0 text-[0.8125rem] leading-4 font-medium aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary'

export function FilterSection(props: FilterSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [expanded, setExpanded] = useState(false)
  const all = props.value === FILTER_ALL
  const options = props.options ?? []
  if (!options.length && !props.children && all) return null

  const canExpand = props.showAllLabel && options.length > MAX_FILTER_ITEMS
  let visible = options
  if (canExpand && !expanded) {
    visible = options.slice(0, MAX_FILTER_ITEMS)
    const selected = options.find((item) => item.value === props.value)
    if (selected && !visible.includes(selected)) {
      visible[MAX_FILTER_ITEMS - 1] = selected
    }
  }

  return (
    <Collapsible defaultOpen className='border-border/70 border-t py-3'>
      <div className='flex items-center justify-between gap-2'>
        <CollapsibleTrigger className='group focus-visible:ring-ring flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-md text-start text-sm font-semibold wrap-anywhere outline-none focus-visible:ring-2 xl:min-h-7'>
          {props.title}
          <ChevronDown
            aria-hidden='true'
            className='text-muted-foreground size-3.5 shrink-0 transition-transform group-aria-expanded:rotate-180'
          />
        </CollapsibleTrigger>
        <Button
          type='button'
          variant='ghost'
          size='xs'
          aria-label={
            props.total == null
              ? props.allLabel
              : `${props.allLabel} ${formatNumber(props.total, locale)}`
          }
          aria-pressed={all}
          className='text-muted-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary min-h-8 px-2 xl:min-h-6'
          onClick={() => props.onChange(FILTER_ALL)}
        >
          {all && <Check aria-hidden='true' />}
          {t('All')}
        </Button>
      </div>
      <CollapsibleContent className='pt-2'>
        {props.children}
        {options.length > 0 && (
          <div className='grid grid-cols-2 gap-1.5'>
            {visible.map((option) => {
              const count = formatNumber(option.count, locale)
              return (
                <Button
                  key={option.value}
                  type='button'
                  variant='ghost'
                  size='sm'
                  title={option.label}
                  aria-label={`${option.label} ${count}`}
                  aria-pressed={props.value === option.value}
                  className={cn(
                    filterChoiceClassName,
                    'min-h-10 justify-start gap-1.5 px-2 py-1.5 xl:min-h-8'
                  )}
                  onClick={() => props.onChange(option.value)}
                >
                  {option.icon}
                  <span className='min-w-0 truncate'>{option.label}</span>
                  <span className='text-muted-foreground ms-auto shrink-0 text-xs font-normal tabular-nums'>
                    {count}
                  </span>
                </Button>
              )
            })}
          </div>
        )}
        {canExpand && (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            aria-expanded={expanded}
            className='text-muted-foreground mt-1.5 h-auto min-h-8 w-full text-xs whitespace-normal'
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? t('Show less')
              : `${props.showAllLabel} (${formatNumber(options.length, locale)})`}
            <ChevronDown
              aria-hidden='true'
              className={cn('size-3.5', expanded && 'rotate-180')}
            />
          </Button>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
