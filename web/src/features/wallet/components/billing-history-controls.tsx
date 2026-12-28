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
import {
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { useBillingHistory } from '../hooks/use-billing-history'
import { STATUS_CONFIG } from '../lib/billing'

type BillingHistory = ReturnType<typeof useBillingHistory>

export function BillingHistoryFilters(props: {
  history: BillingHistory
  compact: boolean
  onViewWebhooks: () => void
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const {
    keyword,
    handleSearch,
    isAdmin,
    status,
    provider,
    stale,
    changeFilters,
  } = props.history
  const activeCount = [status, provider, stale].filter(Boolean).length
  const statuses = [
    { value: 'all', label: t('All') },
    ...Object.entries(STATUS_CONFIG).map(([value, entry]) => ({
      value,
      label: t(entry.label),
    })),
  ]

  return (
    <Collapsible
      open={!props.compact || expanded}
      onOpenChange={setExpanded}
      className='flex min-w-0 flex-col gap-3'
    >
      <div className='flex min-w-0 items-center gap-2'>
        <div className='relative min-w-0 flex-1'>
          <Search
            aria-hidden='true'
            className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2'
          />
          <Input
            aria-label={t('Order number')}
            placeholder={t('Search by order number...')}
            value={keyword}
            onChange={(event) => handleSearch(event.target.value)}
            className='h-10 pl-9 sm:h-9'
          />
        </div>
        {isAdmin && props.compact && (
          <CollapsibleTrigger
            render={<Button variant='outline' className='h-10' />}
          >
            <SlidersHorizontal aria-hidden='true' data-icon='inline-start' />
            {t('Filter')}
            {activeCount > 0 && (
              <Badge
                aria-label={t('Active filters: {{count}}', {
                  count: activeCount,
                })}
              >
                {formatNumber(activeCount)}
              </Badge>
            )}
          </CollapsibleTrigger>
        )}
      </div>
      {isAdmin && (
        <CollapsibleContent>
          <div className='grid min-w-0 grid-cols-2 items-end gap-2 max-[359px]:grid-cols-1 sm:grid-cols-4'>
            <div className='grid min-w-0 gap-1.5'>
              <Label htmlFor='billing-status'>{t('Status')}</Label>
              <Select
                items={statuses}
                value={status || 'all'}
                onValueChange={(value) =>
                  changeFilters(
                    value === 'all' ? '' : (value ?? ''),
                    provider,
                    stale
                  )
                }
              >
                <SelectTrigger
                  id='billing-status'
                  className='w-full data-[size=default]:h-10 sm:data-[size=default]:h-9'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {statuses.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <div className='grid min-w-0 gap-1.5'>
              <Label htmlFor='billing-provider'>{t('Provider')}</Label>
              <Input
                id='billing-provider'
                className='h-10 sm:h-9'
                value={provider}
                maxLength={50}
                onChange={(event) =>
                  changeFilters(status, event.target.value, stale)
                }
              />
            </div>
            <Button
              variant={stale ? 'secondary' : 'outline'}
              aria-pressed={stale}
              onClick={() => changeFilters(status, provider, !stale)}
              className='h-auto min-h-10 py-1 wrap-anywhere whitespace-normal sm:min-h-9'
            >
              {t('Pending over one hour')}
            </Button>
            <Button
              variant='outline'
              onClick={props.onViewWebhooks}
              className='h-auto min-h-10 py-1 wrap-anywhere whitespace-normal sm:min-h-9'
            >
              {t('Webhook history')}
            </Button>
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}

export function BillingHistoryPagination(props: { history: BillingHistory }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { page, pageSize, total, handlePageChange, handlePageSizeChange } =
    props.history
  const totalPages = Math.ceil(total / pageSize)
  const pageSizes = [
    { value: '10', label: t('10 / page') },
    { value: '20', label: t('20 / page') },
    { value: '50', label: t('50 / page') },
    { value: '100', label: t('100 / page') },
  ]

  return (
    <nav
      aria-label={t('Page')}
      className='flex w-full min-w-0 flex-wrap items-center justify-between gap-2'
    >
      <span className='text-muted-foreground text-sm max-sm:sr-only sm:mr-auto'>
        {t('Showing')} {formatNumber((page - 1) * pageSize + 1, locale)}-
        {formatNumber(Math.min(page * pageSize, total), locale)} {t('of')}{' '}
        {formatNumber(total, locale)}
      </span>
      <Select
        items={pageSizes}
        value={String(pageSize)}
        onValueChange={(value) => {
          if (value !== null) handlePageSizeChange(Number(value))
        }}
      >
        <SelectTrigger
          aria-label={t('Rows per page')}
          className='max-w-full max-sm:data-[size=default]:h-10'
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent side='top' alignItemWithTrigger={false}>
          <SelectGroup>
            {pageSizes.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <div className='flex max-w-full items-center gap-2'>
        <Button
          variant='outline'
          size='icon'
          onClick={() => handlePageChange(page - 1)}
          aria-label={t('Previous')}
          disabled={page <= 1}
          className='max-sm:size-10'
        >
          <ChevronLeft aria-hidden='true' />
        </Button>
        <span
          className='text-muted-foreground text-sm tabular-nums'
          aria-current='page'
          aria-live='polite'
        >
          {formatNumber(page, locale)} / {formatNumber(totalPages, locale)}
        </span>
        <Button
          variant='outline'
          size='icon'
          onClick={() => handlePageChange(page + 1)}
          aria-label={t('Next')}
          disabled={page >= totalPages}
          className='max-sm:size-10'
        >
          <ChevronRight aria-hidden='true' />
        </Button>
      </div>
    </nav>
  )
}
