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
import { useRouter } from '@tanstack/react-router'
import { createContext, useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SYSTEM_SETTINGS_VIEW } from '@/components/layout/config/system-settings.config'
import { ROLE } from '@/lib/roles'
import { allowsGlobalShortcut } from '@/lib/shortcuts'
import { useAuthStore } from '@/stores/auth-store'

type SearchContextType = {
  open: boolean
  recentSettings: string[]
  setOpen: React.Dispatch<React.SetStateAction<boolean>>
}

const SearchContext = createContext<SearchContextType | null>(null)

type SearchProviderProps = {
  children: React.ReactNode
}

export function SearchProvider({ children }: SearchProviderProps) {
  const [open, setOpen] = useState(false)
  const [recentSettings, setRecentSettings] = useState<string[]>([])
  const router = useRouter()
  const { t } = useTranslation()

  useEffect(() => {
    const reset = useAuthStore.subscribe(({ auth }, { auth: previous }) => {
      if (
        auth.user?.id !== previous.user?.id ||
        auth.user?.role !== previous.user?.role ||
        auth.session?.sid !== previous.session?.sid
      ) {
        setRecentSettings([])
      }
    })
    // Keep only registered paths in memory. Never retain a query, hash, or form value.
    const track = router.subscribe('onResolved', ({ toLocation }) => {
      const path = toLocation.pathname
      if (!SYSTEM_SETTINGS_VIEW.pathPattern.test(path)) return
      if (useAuthStore.getState().auth.user?.role !== ROLE.SUPER_ADMIN) return
      const known = SYSTEM_SETTINGS_VIEW.getNavGroups(t, {}).some((group) =>
        group.items.some((item) =>
          item.items?.some((entry) => entry.url === path)
        )
      )
      if (known) {
        setRecentSettings((previous) =>
          [path, ...previous.filter((url) => url !== path)].slice(0, 3)
        )
      }
    })
    return () => {
      track()
      reset()
    }
  }, [router, t])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (
        e.key === 'k' &&
        (e.metaKey || e.ctrlKey) &&
        allowsGlobalShortcut(e)
      ) {
        e.preventDefault()
        setOpen((open) => !open)
      }
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [])

  return (
    <SearchContext.Provider value={{ open, setOpen, recentSettings }}>
      {children}
    </SearchContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useSearch = () => {
  const searchContext = useContext(SearchContext)

  if (!searchContext) {
    throw new Error('useSearch has to be used within SearchProvider')
  }

  return searchContext
}
