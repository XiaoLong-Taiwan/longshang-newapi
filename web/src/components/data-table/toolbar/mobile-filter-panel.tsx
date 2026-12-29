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
import { ChevronDown, ListFilter } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

type DataTableMobileFilterPanelProps = {
  children: ReactNode
  actions: ReactNode
  compact?: boolean
  defaultCollapsed?: boolean
  activeFilterCount?: number
  collapsedActions?: ReactNode
  primarySearch?: ReactNode
  className?: string
}

export function DataTableMobileFilterPanel(
  props: DataTableMobileFilterPanelProps
) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(!props.defaultCollapsed)
  const countId = useId()
  const countLabel = props.activeFilterCount
    ? t('Active filters: {{count}}', { count: props.activeFilterCount })
    : null
  const content = (
    <CollapsibleContent
      className={
        props.defaultCollapsed ? '-m-1 min-h-0 overflow-y-auto p-1' : undefined
      }
    >
      {props.children}
    </CollapsibleContent>
  )
  let trigger = (
    <CollapsibleTrigger
      aria-label={open ? t('Collapse') : t('Expand')}
      render={
        <Button
          variant='ghost'
          size='icon'
          className={cn(
            'text-muted-foreground hover:text-foreground',
            props.compact ? 'size-9' : 'mr-auto size-7'
          )}
        />
      }
    >
      <ChevronDown
        aria-hidden
        className={cn(
          'transition-transform duration-200',
          props.compact ? 'size-4' : 'size-3.5',
          open && 'rotate-180'
        )}
      />
    </CollapsibleTrigger>
  )
  if (props.defaultCollapsed) {
    trigger = (
      <CollapsibleTrigger
        aria-label={t('Filters')}
        aria-describedby={countLabel ? countId : undefined}
        render={<Button variant='outline' className='h-9 gap-1.5 px-2' />}
      >
        <ListFilter aria-hidden />
        <span className='hidden @min-[20rem]/filters:inline'>
          {t('Filters')}
        </span>
        {countLabel && (
          <>
            <Badge className='min-w-5 px-1 tabular-nums'>
              {formatNumber(props.activeFilterCount)}
            </Badge>
            <span id={countId} className='sr-only'>
              {countLabel}
            </span>
          </>
        )}
      </CollapsibleTrigger>
    )
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn(
        'flex min-w-0 flex-col',
        props.defaultCollapsed
          ? '@container/filters max-h-full min-h-0'
          : 'bg-card/50 rounded-lg border p-2.5',
        (open || props.primarySearch != null) &&
          (props.compact ? 'gap-2.5' : 'gap-2'),
        props.className
      )}
    >
      {props.primarySearch}
      {!props.defaultCollapsed && content}
      <div
        className={cn(
          props.compact
            ? 'grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2'
            : 'flex items-center justify-end gap-1.5'
        )}
      >
        {trigger}
        <div
          role='group'
          aria-label={t('Actions')}
          className={cn(
            'flex items-center justify-end gap-1.5',
            props.compact &&
              'min-w-0 flex-wrap [&>button]:h-auto [&>button]:min-h-9 [&>button]:max-w-full [&>button]:[overflow-wrap:anywhere] [&>button]:whitespace-normal'
          )}
        >
          {!props.defaultCollapsed && !open && countLabel && (
            <Badge
              variant='secondary'
              role='status'
              className='max-w-full whitespace-normal'
            >
              {countLabel}
            </Badge>
          )}
          {!open && props.collapsedActions}
          {props.actions}
        </div>
      </div>
      {props.defaultCollapsed && content}
    </Collapsible>
  )
}
