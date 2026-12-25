/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
*/

export const SETUP_GUIDE_VISIBILITY_STORAGE_KEY =
  'dashboard_overview_setup_guide_expanded'
export const SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY =
  'dashboard_overview_setup_guide_never_show'

function getAccountStorageKey(baseKey: string, userId?: number): string {
  return userId ? `${baseKey}:${userId}` : baseKey
}

function migrateLegacyPreference(
  baseKey: string,
  userId?: number
): string | null {
  if (typeof window === 'undefined' || !userId) return null

  const legacyValue = window.localStorage.getItem(baseKey)
  if (legacyValue === null) return null

  const accountKey = getAccountStorageKey(baseKey, userId)
  window.localStorage.setItem(accountKey, legacyValue)
  window.localStorage.removeItem(baseKey)
  return legacyValue
}

export function getSavedSetupGuideExpanded(userId?: number): boolean | null {
  if (typeof window === 'undefined') return null

  const key = getAccountStorageKey(SETUP_GUIDE_VISIBILITY_STORAGE_KEY, userId)
  const saved =
    window.localStorage.getItem(key) ??
    migrateLegacyPreference(SETUP_GUIDE_VISIBILITY_STORAGE_KEY, userId)
  if (saved === 'expanded') return true
  if (saved === 'collapsed') return false
  return null
}

export function saveSetupGuideExpanded(
  expanded: boolean,
  userId?: number
): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(
    getAccountStorageKey(SETUP_GUIDE_VISIBILITY_STORAGE_KEY, userId),
    expanded ? 'expanded' : 'collapsed'
  )
}

export function getSetupGuideNeverShow(userId?: number): boolean {
  if (typeof window === 'undefined') return false

  const key = getAccountStorageKey(SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY, userId)
  const saved =
    window.localStorage.getItem(key) ??
    migrateLegacyPreference(SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY, userId)
  return saved === 'true'
}

export function setSetupGuideNeverShow(
  userId: number | undefined,
  value: boolean
): void {
  if (typeof window === 'undefined') return

  const key = getAccountStorageKey(SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY, userId)
  if (value) {
    window.localStorage.setItem(key, 'true')
  } else {
    window.localStorage.removeItem(key)
    window.localStorage.removeItem(SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY)
  }
}
