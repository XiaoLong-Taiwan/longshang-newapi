import { ChevronDown } from 'lucide-react'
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
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useCompactContainer } from '@/hooks/use-compact-container'
import { cn } from '@/lib/utils'

import { TruncatedCell } from '../core/truncated-cell'
import { staticDataTableClassNames } from './static-data-table-classnames'

type StaticDataTableBaseProps = {
  className?: string
  tableClassName?: string
  containerProps?: Omit<React.ComponentProps<'div'>, 'className' | 'children'>
  tableProps?: Omit<
    React.ComponentProps<typeof Table>,
    'className' | 'children'
  >
}

type CompactColumns<TData> = {
  minWidth: number
  title: string
  selection?: string
  actions?: string
  /** Column identifiers to keep above the details disclosure. */
  summary?: string[]
  /** Show critical rows first in the summary, preserving the original row indices. */
  priority?: (row: TData) => number
}

type StaticDataTableDataProps<TData = unknown> = StaticDataTableBaseProps & {
  columns: StaticDataTableColumn<TData>[]
  compact?: CompactColumns<TData>
  data: TData[]
  getRowKey?: (row: TData, index: number) => React.Key
  getRowClassName?: (row: TData, index: number) => string | undefined
  renderRow?: (row: TData, index: number) => React.ReactNode
  empty?: boolean
  emptyContent?: React.ReactNode
  emptyClassName?: string
  headerRowClassName?: string
}

type StaticDataTableChildrenProps = StaticDataTableBaseProps & {
  children: React.ReactNode
  columns?: never
  data?: never
}

type StaticDataTableProps<TData = unknown> =
  | StaticDataTableDataProps<TData>
  | StaticDataTableChildrenProps

export type StaticDataTableColumn<TData = unknown> = {
  id: string
  header: React.ReactNode
  className?: string
  cellClassName?: string | ((row: TData, index: number) => string | undefined)
  cell?: (row: TData, index: number) => React.ReactNode
}

export function StaticDataTable<TData = unknown>(
  props: StaticDataTableProps<TData>
) {
  const { className, tableClassName, containerProps, tableProps } = props

  if (props.columns && props.compact && !props.renderRow) {
    return <ResponsiveStaticTable {...props} compact={props.compact} />
  }

  return (
    <div
      className={cn(staticDataTableClassNames.container, className)}
      {...containerProps}
    >
      <Table className={tableClassName} {...tableProps}>
        {props.columns !== undefined ? (
          <StaticDataTableWithColumns {...props} />
        ) : (
          props.children
        )}
      </Table>
    </div>
  )
}

function ResponsiveStaticTable<TData>(
  props: StaticDataTableDataProps<TData> & { compact: CompactColumns<TData> }
) {
  const { compact: layout, columns, data, containerProps } = props
  const { t } = useTranslation()
  const { ref, compact } = useCompactContainer(layout.minWidth)
  const select = columns.find((c) => c.id === layout.selection)
  const title = columns.find((c) => c.id === layout.title)
  const actions = columns.find((c) => c.id === layout.actions)
  const fields = columns.filter(
    (c) => c !== select && c !== title && c !== actions
  )
  const summary = fields.filter((c) => layout.summary?.includes(c.id))
  const details = fields.filter((c) => !summary.includes(c))
  let content: React.ReactNode
  if (props.empty ?? !data.length) {
    content = (
      <div
        className={cn(
          'text-muted-foreground p-5 text-center text-sm wrap-anywhere',
          props.emptyClassName
        )}
      >
        {props.emptyContent}
      </div>
    )
  } else if (!compact || !title) {
    content = (
      <Table className={props.tableClassName} {...props.tableProps}>
        <StaticDataTableWithColumns {...props} />
      </Table>
    )
  } else {
    const items = data.map((row, index) => ({
      row,
      index,
      priority: layout.priority?.(row) ?? 0,
    }))
    if (layout.priority) items.sort((a, b) => b.priority - a.priority)
    content = (
      <>
        {select && (
          <div className='flex items-center gap-2 border-b p-3 text-sm'>
            {select.header}
            {t('Select all')}
          </div>
        )}
        <ul className='divide-y text-sm'>
          {items.map(({ row, index }) => (
            <li
              key={props.getRowKey?.(row, index) ?? index}
              className={cn(
                'min-w-0 space-y-2 p-3 wrap-anywhere',
                props.getRowClassName?.(row, index)
              )}
            >
              <div className='flex min-w-0 flex-wrap items-center gap-2'>
                {select?.cell?.(row, index)}
                <div className='min-w-0 flex-[1_1_6rem] font-medium'>
                  {title.cell?.(row, index)}
                </div>
                {actions && (
                  <div className='ms-auto max-w-full min-w-0'>
                    {actions.cell?.(row, index)}
                  </div>
                )}
              </div>
              {summary.length > 0 && (
                <StaticCardFields columns={summary} row={row} index={index} />
              )}
              {details.length > 0 && (
                <Collapsible>
                  <CollapsibleTrigger
                    render={
                      <Button
                        type='button'
                        variant='ghost'
                        className='w-full justify-between aria-expanded:[&_svg]:rotate-180'
                      />
                    }
                  >
                    {t('Details')}
                    <ChevronDown aria-hidden='true' />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <StaticCardFields
                      columns={details}
                      row={row}
                      index={index}
                    />
                  </CollapsibleContent>
                </Collapsible>
              )}
            </li>
          ))}
        </ul>
      </>
    )
  }
  return (
    <div
      {...containerProps}
      className={cn(
        staticDataTableClassNames.container,
        'min-w-0 max-w-full',
        props.className
      )}
    >
      <div data-slot='static-table-body' ref={ref} className='min-w-0'>
        {content}
      </div>
    </div>
  )
}

function StaticCardFields<TData>(props: {
  columns: StaticDataTableColumn<TData>[]
  row: TData
  index: number
}) {
  return (
    <dl className='grid min-w-0 gap-2 py-1'>
      {props.columns.map((column) => (
        <div key={column.id} className='min-w-0'>
          <dt className='text-muted-foreground text-xs'>{column.header}</dt>
          <dd className='min-w-0 whitespace-pre-wrap'>
            {column.cell?.(props.row, props.index)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function StaticDataTableWithColumns<TData>({
  columns,
  data,
  getRowKey,
  getRowClassName,
  renderRow,
  empty,
  emptyContent,
  emptyClassName,
  headerRowClassName,
}: StaticDataTableDataProps<TData>) {
  const isEmpty = empty ?? (data !== undefined && data.length === 0)
  const bodyRows = data.map((row, index) => (
    <StaticDataTableRow
      key={getRowKey?.(row, index) ?? index}
      row={row}
      index={index}
      columns={columns}
      getRowClassName={getRowClassName}
      renderRow={renderRow}
    />
  ))

  return (
    <>
      <TableHeader>
        <TableRow className={headerRowClassName}>
          {columns.map((column) => (
            <TableHead key={column.id} className={column.className}>
              {column.header}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {isEmpty ? (
          <StaticDataTableEmptyRow
            colSpan={columns.length}
            className={emptyClassName}
          >
            {emptyContent}
          </StaticDataTableEmptyRow>
        ) : (
          bodyRows
        )}
      </TableBody>
    </>
  )
}

type StaticDataTableRowProps<TData> = Required<
  Pick<StaticDataTableDataProps<TData>, 'columns'>
> &
  Pick<StaticDataTableDataProps<TData>, 'getRowClassName' | 'renderRow'> & {
    row: TData
    index: number
  }

function StaticDataTableRow<TData>({
  row,
  index,
  columns,
  getRowClassName,
  renderRow,
}: StaticDataTableRowProps<TData>) {
  if (renderRow) {
    return <>{renderRow(row, index)}</>
  }

  return (
    <TableRow className={getRowClassName?.(row, index)}>
      {columns.map((column) => (
        <TableCell
          key={column.id}
          className={cn(
            'max-w-full min-w-0 overflow-hidden',
            getStaticCellClassName(column, row, index)
          )}
        >
          {renderStaticCellContent(column, row, index)}
        </TableCell>
      ))}
    </TableRow>
  )
}

function renderStaticCellContent<TData>(
  column: StaticDataTableColumn<TData>,
  row: TData,
  index: number
) {
  const content = column.cell?.(row, index)
  const textContent = getPrimitiveTextContent(content)

  if (!textContent) return content

  return <TruncatedCell tooltipContent={textContent}>{content}</TruncatedCell>
}

function getPrimitiveTextContent(content: React.ReactNode): string | null {
  if (typeof content === 'string' || typeof content === 'number') {
    return String(content)
  }

  if (
    React.isValidElement<{ children?: React.ReactNode }>(content) &&
    (typeof content.props.children === 'string' ||
      typeof content.props.children === 'number')
  ) {
    return String(content.props.children)
  }

  return null
}

function getStaticCellClassName<TData>(
  column: StaticDataTableColumn<TData>,
  row: TData,
  index: number
) {
  return typeof column.cellClassName === 'function'
    ? column.cellClassName(row, index)
    : column.cellClassName
}

type StaticDataTableEmptyRowProps = {
  colSpan: number
  children: React.ReactNode
  className?: string
}

function StaticDataTableEmptyRow({
  colSpan,
  children,
  className,
}: StaticDataTableEmptyRowProps) {
  return (
    <TableRow>
      <TableCell
        colSpan={colSpan}
        className={cn('h-24 text-center', className)}
      >
        {children}
      </TableCell>
    </TableRow>
  )
}
