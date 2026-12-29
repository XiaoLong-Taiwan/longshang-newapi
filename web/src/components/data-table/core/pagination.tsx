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
import type { Table } from '@tanstack/react-table'
import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  ChevronsLeft as DoubleArrowLeftIcon,
  ChevronsRight as DoubleArrowRightIcon,
} from 'lucide-react'
import { useId, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useCompactContainer } from '@/hooks/use-compact-container'
import { formatNumber } from '@/lib/format'
import { cn, getPageNumbers } from '@/lib/utils'

type DataTablePaginationProps<TData> = {
  compact?: boolean
} & (
  | { table: Table<TData> }
  | {
      table?: never
      rowCount: number
      pageCount: number
      pageIndex: number
      onPageIndexChange: (pageIndex: number) => void
    }
)

const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50, 100] as const
const PAGE_SIZE_SELECT_ITEMS = PAGE_SIZE_OPTIONS.map((pageSize) => ({
  value: `${pageSize}`,
  label: pageSize,
}))

export function DataTablePagination<TData>(
  props: DataTablePaginationProps<TData>
) {
  const { t } = useTranslation()
  const pageDescriptionId = useId()
  const table = props.table
  const totalRows = props.table ? props.table.getRowCount() : props.rowCount
  const totalPages = props.table ? props.table.getPageCount() : props.pageCount
  const pageDigits = String(totalPages).length
  // Allow room for both the current and last page buttons on very long lists.
  const fullWidth = pageDigits > 4 ? 768 : 640
  const { ref, compact } = useCompactContainer<HTMLElement>(
    props.compact ? 0 : fullWidth
  )
  const isCompact = props.compact || compact
  const showPagination =
    totalRows > 0 && (table !== undefined || totalPages > 1)
  if (!showPagination) return null

  const pageIndex = props.table
    ? props.table.getState().pagination.pageIndex
    : props.pageIndex
  const setPageIndex = props.table
    ? props.table.setPageIndex
    : props.onPageIndexChange
  const currentPage = pageIndex + 1
  const pageSize = table?.getState().pagination.pageSize
  const canPreviousPage = table?.getCanPreviousPage() ?? pageIndex > 0
  const canNextPage = table?.getCanNextPage() ?? currentPage < totalPages
  const pageNumbers = getPageNumbers(currentPage, totalPages)
  const pageItems = pageNumbers.map((page, index) => ({
    page,
    key: page === '...' ? `gap-after-${pageNumbers[index - 1]}` : String(page),
  }))

  const pageButtonClass = cn(
    'text-muted-foreground hover:text-foreground disabled:text-muted-foreground/50 p-0',
    isCompact ? 'size-11' : 'size-8'
  )
  const canJump = totalPages > 4
  const compactSummary = isCompact && table && totalPages > 1
  const totalLabel = t('Total:')
  const jumpProps: ComponentProps<'input'> = {
    inputMode: 'numeric',
    enterKeyHint: 'go',
    'aria-label': t('Jump to page'),
    onBlur: (event) => {
      event.currentTarget.value = event.currentTarget.defaultValue
    },
    onKeyDown: (event) => {
      if (event.nativeEvent.isComposing) return
      const input = event.currentTarget
      if (event.key === 'Escape') {
        input.value = input.defaultValue
        input.select()
        return
      }
      if (event.key !== 'Enter') return
      event.preventDefault()
      const page = Number(input.value)
      if (/^\d+$/.test(input.value) && page >= 1 && page <= totalPages) {
        setPageIndex(page - 1)
        input.value = input.defaultValue
      } else {
        input.select()
      }
    },
  }
  return (
    <nav
      ref={ref}
      aria-label={t('Page')}
      className={cn(
        '@container/pagination flex w-full min-w-0 items-center text-sm',
        isCompact ? 'justify-between gap-1' : 'justify-end gap-2'
      )}
    >
      <div
        className={
          compactSummary
            ? '@container/summary flex min-w-20 flex-1 flex-wrap items-center justify-between gap-x-1'
            : 'contents'
        }
      >
        <span
          className={cn(
            'text-muted-foreground flex flex-wrap gap-x-1 leading-tight tabular-nums @max-[10rem]/summary:text-xs',
            compactSummary && 'flex-1 whitespace-nowrap'
          )}
        >
          {compactSummary ? (
            <span className='@max-[6.25rem]/summary:sr-only'>{totalLabel}</span>
          ) : (
            totalLabel
          )}{' '}
          {formatNumber(totalRows)}
        </span>
        {table && (
          <div className='flex items-center gap-1.5'>
            {!isCompact && (
              <span className='text-muted-foreground hidden @4xl/pagination:inline'>
                {t('Rows per page')}
              </span>
            )}
            <Select
              items={PAGE_SIZE_SELECT_ITEMS}
              value={`${pageSize}`}
              onValueChange={(value) => {
                if (value) table.setPageSize(Number(value))
              }}
            >
              <SelectTrigger
                aria-label={t('Rows per page')}
                className={cn(
                  'text-foreground font-medium tabular-nums',
                  isCompact
                    ? 'w-15 gap-1 px-1 data-[size=default]:h-11 @max-[6.25rem]/summary:data-[size=default]:h-8'
                    : 'w-[70px]'
                )}
              >
                <SelectValue placeholder={pageSize} />
              </SelectTrigger>
              <SelectContent side='top' alignItemWithTrigger={false}>
                <SelectGroup>
                  {PAGE_SIZE_OPTIONS.map((pageSize) => (
                    <SelectItem key={pageSize} value={`${pageSize}`}>
                      {pageSize}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {totalPages > 1 && (
        <div
          className={cn(
            'flex min-w-0 items-center justify-center',
            isCompact ? 'gap-1' : 'gap-1.5'
          )}
        >
          {!isCompact && (
            <Button
              variant='outline'
              className={pageButtonClass}
              onClick={() => setPageIndex(0)}
              disabled={!canPreviousPage}
              aria-label={t('Go to first page')}
            >
              <DoubleArrowLeftIcon />
            </Button>
          )}
          <Button
            variant='outline'
            className={pageButtonClass}
            onClick={
              table ? table.previousPage : () => setPageIndex(pageIndex - 1)
            }
            disabled={!canPreviousPage}
            aria-label={t('Go to previous page')}
          >
            <ChevronLeftIcon />
          </Button>
          {isCompact && canJump && (
            <InputGroup className='h-11 w-auto max-w-[max(6rem,30cqw)] flex-wrap justify-center tabular-nums'>
              <InputGroupInput
                key={currentPage}
                {...jumpProps}
                defaultValue={currentPage}
                size={pageDigits > 4 ? pageDigits + 1 : pageDigits}
                className='h-auto w-auto min-w-8 flex-auto self-stretch px-1 py-0 text-center'
                aria-describedby={pageDescriptionId}
                onFocus={(event) => event.currentTarget.select()}
              />
              <InputGroupAddon
                align='inline-end'
                aria-hidden='true'
                className='py-0 pr-1.5 whitespace-nowrap @max-xs/pagination:pr-1 @max-xs/pagination:text-xs'
              >
                / {totalPages}
              </InputGroupAddon>
              <span
                id={pageDescriptionId}
                className='sr-only'
                aria-live='polite'
                aria-current='page'
              >
                {t('Page {{current}} of {{total}}', {
                  current: currentPage,
                  total: totalPages,
                })}
              </span>
            </InputGroup>
          )}
          {isCompact && !canJump && (
            <span
              className='tabular-nums'
              aria-live='polite'
              aria-current='page'
            >
              {currentPage} / {Math.max(1, totalPages)}
            </span>
          )}
          {!isCompact &&
            pageItems.map(({ page, key }) =>
              typeof page === 'number' ? (
                <Button
                  key={key}
                  variant={currentPage === page ? 'default' : 'outline'}
                  className={cn(
                    'h-8 min-w-8 px-2 tabular-nums',
                    currentPage === page
                      ? 'font-semibold'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  aria-current={currentPage === page ? 'page' : undefined}
                  aria-label={t('Go to page {{page}}', { page })}
                  onClick={() => setPageIndex(page - 1)}
                >
                  {page}
                </Button>
              ) : (
                <span
                  key={key}
                  aria-hidden
                  className='text-muted-foreground/60'
                >
                  …
                </span>
              )
            )}
          <Button
            variant='outline'
            className={pageButtonClass}
            onClick={table ? table.nextPage : () => setPageIndex(pageIndex + 1)}
            disabled={!canNextPage}
            aria-label={t('Go to next page')}
          >
            <ChevronRightIcon />
          </Button>
          {!isCompact && (
            <Button
              variant='outline'
              className={pageButtonClass}
              onClick={() => setPageIndex(totalPages - 1)}
              disabled={!canNextPage}
              aria-label={t('Go to last page')}
            >
              <DoubleArrowRightIcon />
            </Button>
          )}
          {!isCompact && canJump && (
            <Input
              key={currentPage}
              {...jumpProps}
              placeholder={t('Page')}
              className='w-20 text-center tabular-nums'
            />
          )}
        </div>
      )}
    </nav>
  )
}
