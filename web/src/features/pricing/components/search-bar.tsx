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
import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useTableSearch } from '@/components/data-table/hooks/use-table-search'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { allowsGlobalShortcut, shortcutModifier } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'

export interface SearchBarProps {
  value: string
  onChange: (value: string) => void
  onClear: () => void
  placeholder?: string
  className?: string
  enableShortcut?: boolean
  debounceMs?: number
  resetKey?: string
}

export function SearchBar(props: SearchBarProps) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const search = useTableSearch(
    props.value,
    props.onChange,
    props.debounceMs ?? 0
  )

  const [previousKey, setPreviousKey] = useState(props.resetKey)
  if (previousKey !== props.resetKey) {
    setPreviousKey(props.resetKey)
    search.resetInput()
  }

  useEffect(() => {
    if (props.enableShortcut === false) return

    function handleKeyDown(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        allowsGlobalShortcut(e) &&
        e.key === 'k'
      ) {
        e.preventDefault()
        inputRef.current?.focus()
      }
      if (
        !e.defaultPrevented &&
        !e.isComposing &&
        e.key === 'Escape' &&
        document.activeElement === inputRef.current
      ) {
        inputRef.current?.blur()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [props.enableShortcut])

  return (
    <div className={cn('relative', props.className)}>
      <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2' />
      <Input
        ref={inputRef}
        type='search'
        placeholder={props.placeholder || t('Search models...')}
        value={search.inputValue}
        onChange={search.onChange}
        onCompositionStart={search.onCompositionStart}
        onCompositionEnd={search.onCompositionEnd}
        className={cn(
          'border-border/60 bg-card placeholder:text-muted-foreground',
          'hover:border-border',
          'focus:border-primary/50 focus:ring-primary/20 focus:ring-2',
          'h-12 w-full rounded-lg border pr-16 pl-10 text-sm transition-all outline-none'
        )}
        aria-label={t('Search models')}
      />
      <div className='absolute top-1/2 right-2.5 flex -translate-y-1/2 items-center gap-1'>
        {search.inputValue ? (
          <Button
            variant='ghost'
            size='icon'
            onClick={() => {
              search.resetInput()
              props.onClear()
            }}
            className='text-muted-foreground hover:text-foreground size-10'
            aria-label={t('Clear search')}
          >
            <X className='size-4' />
          </Button>
        ) : (
          props.enableShortcut !== false && (
            <kbd className='bg-muted text-muted-foreground pointer-events-none hidden rounded border px-1.5 py-0.5 font-mono text-xs sm:pointer-fine:inline-block'>
              {shortcutModifier()} K
            </kbd>
          )
        )}
      </div>
    </div>
  )
}
