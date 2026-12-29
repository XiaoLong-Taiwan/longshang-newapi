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
import { useNavigate } from '@tanstack/react-router'
import { Laptop, Moon, Sun } from 'lucide-react'
import React from 'react'
import { useTranslation } from 'react-i18next'

import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { useSearch } from '@/context/search-provider'
import { useTheme } from '@/context/theme-provider'

import { NavigationCommands } from './navigation-commands'

export function CommandMenu() {
  const { open, setOpen } = useSearch()
  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <CommandMenuContent />
    </CommandDialog>
  )
}

function CommandMenuContent() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const { setOpen } = useSearch()
  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setOpen(false)
      command()
    },
    [setOpen]
  )

  return (
    <Command className='h-auto min-h-0 rounded-md! p-2 sm:p-3 [&_[cmdk-item]]:min-h-11 [&_[cmdk-item]]:rounded-md! [&_[cmdk-item]]:px-3 [&_[cmdk-item]]:text-base [&_[cmdk-item]]:font-normal'>
      <CommandInput
        placeholder={t('Type a command or search...')}
        className='h-full min-w-0 text-base'
        inputGroupClassName='h-12! rounded-md! px-2'
      />
      <CommandList className='mt-2 max-h-[min(32rem,calc(var(--dialog-available-height)-6rem))] min-h-0'>
        <NavigationCommands
          onSelect={(to) => runCommand(() => navigate({ to }))}
        />
        <CommandSeparator />
        <CommandGroup heading={t('Theme')}>
          <CommandItem onSelect={() => runCommand(() => setTheme('light'))}>
            <Sun /> <span>{t('Light')}</span>
          </CommandItem>
          <CommandItem onSelect={() => runCommand(() => setTheme('dark'))}>
            <Moon className='scale-90' />
            <span>{t('Dark')}</span>
          </CommandItem>
          <CommandItem onSelect={() => runCommand(() => setTheme('system'))}>
            <Laptop />
            <span>{t('System')}</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
