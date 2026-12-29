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
import { useCallback, useSyncExternalStore } from 'react'

type Listener = () => void
type MediaSubscription = {
  media: MediaQueryList
  listeners: Set<Listener>
  notify: Listener
}

// Keep only committed subscriptions. A discarded render must not retain a query.
const activeQueries = new Map<string, MediaSubscription>()
const getServerSnapshot = () => false

/**
 * React hook for responsive media queries
 * @param query - CSS media query string (e.g., "(max-width: 640px)")
 * @returns boolean indicating if the query matches
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: Listener) => {
      let entry = activeQueries.get(query)
      if (!entry) {
        const media = window.matchMedia(query)
        const listeners = new Set<Listener>()
        const notify = () => listeners.forEach((listener) => listener())
        media.addEventListener('change', notify)
        entry = { media, listeners, notify }
        activeQueries.set(query, entry)
      }

      const { media, listeners, notify } = entry
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
        if (listeners.size) return
        media.removeEventListener('change', notify)
        activeQueries.delete(query)
      }
    },
    [query]
  )
  const getSnapshot = useCallback(
    () => (activeQueries.get(query)?.media ?? window.matchMedia(query)).matches,
    [query]
  )
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

export function useIsMobile() {
  return useMediaQuery('(max-width: 767px)')
}
