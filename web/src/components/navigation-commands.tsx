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
import { useLocation } from '@tanstack/react-router'
import { useCommandState } from 'cmdk'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { SYSTEM_SETTINGS_VIEW } from '@/components/layout/config/system-settings.config'
import type { NavGroup } from '@/components/layout/types'
import { Button } from '@/components/ui/button'
import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from '@/components/ui/command'
import { useSearch } from '@/context/search-provider'
import { useRootNavGroups } from '@/hooks/use-sidebar-view'

type NavigationEntry = {
  url: string
  title: string
  category?: string
  keywords?: string[]
}

function navigationEntries(group: NavGroup): NavigationEntry[] {
  const entries: NavigationEntry[] = []
  for (const item of group.items) {
    if (item.url) entries.push({ ...item, url: item.url })
    for (const child of item.items ?? []) {
      if (child.url) {
        entries.push({ ...child, url: child.url, category: item.title })
      }
    }
  }
  return entries
}

type NavigationCommandsProps = { onSelect: (to: string) => void }

function NavigationGroup(
  props: NavigationCommandsProps & {
    title: string
    entries: NavigationEntry[]
  }
) {
  if (!props.entries.length) return null
  return (
    <CommandGroup heading={props.title}>
      {props.entries.map((entry) => (
        <CommandItem
          key={entry.title + entry.url}
          value={entry.category ? entry.url : entry.title}
          keywords={[
            entry.title,
            entry.category ?? '',
            ...(entry.keywords ?? []),
          ]}
          onSelect={() => props.onSelect(entry.url)}
        >
          <ArrowRight aria-hidden className='text-muted-foreground/80' />
          <span className='flex min-w-0 flex-1 flex-wrap items-center gap-x-1 wrap-anywhere'>
            {entry.category && (
              <>
                <span className='text-muted-foreground text-sm'>
                  {entry.category}
                </span>
                <ChevronRight aria-hidden />
              </>
            )}
            <span>{entry.title}</span>
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}

export function NavigationCommands(props: NavigationCommandsProps) {
  const { t } = useTranslation()
  const { recentSettings } = useSearch()
  const root = useRootNavGroups()
  const searching = useCommandState((state) => Boolean(state.search.trim()))
  const inSettings = useLocation({
    select: (location) =>
      SYSTEM_SETTINGS_VIEW.pathPattern.test(location.pathname),
  })
  // Only the built-in, role- and module-filtered admin link grants this workspace.
  const allowed = root.some(
    (group) =>
      group.id === 'admin' &&
      group.items.some(
        (item) => item.url && SYSTEM_SETTINGS_VIEW.pathPattern.test(item.url)
      )
  )
  const settings = useMemo(
    () =>
      allowed
        ? SYSTEM_SETTINGS_VIEW.getNavGroups(t, {}).flatMap(navigationEntries)
        : [],
    [allowed, t]
  )
  const recent = searching
    ? []
    : recentSettings.flatMap((url) =>
        settings.filter((entry) => entry.url === url)
      )
  const categories = new Map<string, string>()
  for (const entry of settings) {
    if (entry.category) {
      categories.set(
        entry.category,
        entry.url.slice(0, entry.url.lastIndexOf('/'))
      )
    }
  }

  return (
    <>
      <CommandEmpty>
        <p>{t('No results found.')}</p>
        {categories.size > 0 && (
          <div className='mt-3 space-y-2 px-2'>
            <p className='text-muted-foreground'>
              {t('Browse settings categories')}
            </p>
            <div className='flex flex-wrap justify-center gap-2'>
              {Array.from(categories, ([title, url]) => (
                <Button
                  key={url}
                  variant='outline'
                  className='h-auto min-h-10 max-w-full whitespace-normal'
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.stopPropagation()
                  }}
                  onClick={() => props.onSelect(url)}
                >
                  {title}
                </Button>
              ))}
            </div>
          </div>
        )}
      </CommandEmpty>
      <NavigationGroup
        title={t('Recently opened settings')}
        entries={recent}
        onSelect={props.onSelect}
      />
      {(!inSettings || !allowed) &&
        root.map((group) => (
          <NavigationGroup
            key={group.id || group.title}
            title={group.title}
            entries={navigationEntries(group)}
            onSelect={props.onSelect}
          />
        ))}
      {(searching || inSettings) && (
        <NavigationGroup
          title={t('System Settings')}
          entries={settings.filter((entry) => !recent.includes(entry))}
          onSelect={props.onSelect}
        />
      )}
    </>
  )
}
