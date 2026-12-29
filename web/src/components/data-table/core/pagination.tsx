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
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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
  const navRef = useRef<HTMLElement>(null)
  const [narrow, setNarrow] = useState(false)
  const isCompact = props.compact || narrow
  const table = props.table
  const totalRows = props.table ? props.table.getRowCount() : props.rowCount
  const totalPages = props.table ? props.table.getPageCount() : props.pageCount
  const showPagination =
    totalRows > 0 && (table !== undefined || totalPages > 1)
  useEffect(() => {
    const nav = navRef.current
    if (props.compact || !nav || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < 640)
    })
    observer.observe(nav)
    return () => observer.disconnect()
  }, [props.compact, showPagination])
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
  return (
    <nav
      ref={navRef}
      aria-label={t('Page')}
      className={cn(
        '@container/pagination flex w-full min-w-0 flex-wrap items-center gap-2 text-sm',
        isCompact ? 'justify-between' : 'justify-end'
      )}
    >
      <span className='text-muted-foreground min-w-0 text-sm [overflow-wrap:anywhere] tabular-nums'>
        {t('Total:')} {formatNumber(totalRows)}
      </span>
      {table && (
        <div className='flex items-center gap-1.5'>
          {!isCompact && (
            <span className='text-muted-foreground hidden @3xl/pagination:inline'>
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
                'text-foreground w-[70px] font-medium tabular-nums',
                isCompact ? 'h-11' : 'h-8'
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
      {totalPages > 1 && (
        <div className='flex max-w-full flex-wrap items-center justify-center gap-1.5'>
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
          {isCompact ? (
            <span
              className='tabular-nums'
              aria-live='polite'
              aria-current='page'
            >
              {currentPage} / {Math.max(1, totalPages)}
            </span>
          ) : (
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
        </div>
      )}
      {totalPages > 4 && (
        <Input
          key={currentPage}
          inputMode='numeric'
          enterKeyHint='go'
          aria-label={t('Jump to page')}
          placeholder={t('Page')}
          className={cn('w-20 text-center tabular-nums', isCompact && 'h-11')}
          onBlur={(event) => {
            event.currentTarget.value = ''
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.currentTarget.value = ''
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            const input = event.currentTarget
            const page = Number(input.value)
            if (/^\d+$/.test(input.value) && page >= 1 && page <= totalPages) {
              setPageIndex(page - 1)
              input.value = ''
            } else {
              input.select()
            }
          }}
        />
      )}
    </nav>
  )
}
