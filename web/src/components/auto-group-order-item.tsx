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
import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react'
import { Reorder, useDragControls } from 'motion/react'
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type GroupMoveProps = {
  group: string
  index: number
  count: number
  disabled?: boolean
  onMove: (index: number, direction: 'up' | 'down') => void
}

type AutoGroupOrderItemProps = GroupMoveProps & {
  /** The reorder value when it differs from the shown name; defaults to `group`. */
  value?: string
  leading?: ReactNode
  children?: ReactNode
  /** Editable content replaces the compact group label and action buttons. */
  editor?: ReactNode
  className?: string
  onRemove?: (group: string) => void
}

export function AutoGroupOrderItem(props: AutoGroupOrderItemProps) {
  const { t } = useTranslation()
  const dragControls = useDragControls()

  const handleDragStart = (event: PointerEvent<HTMLButtonElement>) => {
    if (!props.disabled) dragControls.start(event)
  }

  const handleDragKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (props.disabled) return
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      props.onMove(props.index, 'up')
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      props.onMove(props.index, 'down')
    }
  }

  return (
    <Reorder.Item
      value={props.value ?? props.group}
      dragListener={false}
      dragMomentum={false}
      dragControls={dragControls}
      className={cn(
        'bg-background relative flex min-w-0 items-center gap-2 rounded-lg border p-2',
        props.className
      )}
    >
      <Button
        type='button'
        variant='ghost'
        size='icon-sm'
        className='text-muted-foreground cursor-grab touch-none active:cursor-grabbing max-sm:size-9'
        aria-label={t('Drag {{group}} to reorder', { group: props.group })}
        title={t('Drag {{group}} to reorder', { group: props.group })}
        aria-keyshortcuts='ArrowUp ArrowDown'
        disabled={props.disabled}
        onPointerDown={handleDragStart}
        onKeyDown={handleDragKeyDown}
      >
        <GripVertical aria-hidden />
      </Button>
      {props.editor ? (
        <div className='min-w-0 flex-1'>{props.editor}</div>
      ) : (
        <>
          {props.leading}
          <div className='flex min-w-0 flex-1 flex-wrap items-center gap-2'>
            <span
              className='min-w-0 truncate text-sm font-medium'
              title={props.group}
            >
              {props.group}
            </span>
            {props.children}
          </div>
        </>
      )}
      {!props.editor && (
        <div className='flex shrink-0 gap-1'>
          <GroupMoveButtons {...props} />
          {props.onRemove && (
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              disabled={props.disabled}
              aria-label={t('Remove {{group}}', { group: props.group })}
              onClick={() => props.onRemove?.(props.value ?? props.group)}
            >
              <X aria-hidden />
            </Button>
          )}
        </div>
      )}
    </Reorder.Item>
  )
}

export function GroupMoveButtons(props: GroupMoveProps) {
  const { t } = useTranslation()
  return (
    <>
      <Button
        type='button'
        variant='ghost'
        size='icon-sm'
        className='max-sm:size-9'
        disabled={props.disabled || props.index === 0}
        aria-label={t('Move {{group}} up', { group: props.group })}
        onClick={() => props.onMove(props.index, 'up')}
      >
        <ArrowUp aria-hidden />
      </Button>
      <Button
        type='button'
        variant='ghost'
        size='icon-sm'
        className='max-sm:size-9'
        disabled={props.disabled || props.index === props.count - 1}
        aria-label={t('Move {{group}} down', { group: props.group })}
        onClick={() => props.onMove(props.index, 'down')}
      >
        <ArrowDown aria-hidden />
      </Button>
    </>
  )
}
