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

import { useEffect, useSyncExternalStore } from 'react'

import { readGuidePreference, writeGuidePreference } from '@/lib/guide-storage'

export const SETUP_GUIDE_VISIBILITY_STORAGE_KEY =
  'dashboard_overview_setup_guide_expanded'
export const SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY =
  'dashboard_overview_setup_guide_never_show'
const changeEvent = 'setup-guide-preferences-changed'

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange)
  window.addEventListener(changeEvent, onChange)
  return () => {
    window.removeEventListener('storage', onChange)
    window.removeEventListener(changeEvent, onChange)
  }
}

function readSetupGuide(userId?: number) {
  if (!userId) return 'auto'
  const hidden =
    readGuidePreference(`${SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY}:${userId}`) ??
    readGuidePreference(SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY)
  if (hidden === 'true') return 'hidden'
  const state =
    readGuidePreference(`${SETUP_GUIDE_VISIBILITY_STORAGE_KEY}:${userId}`) ??
    readGuidePreference(SETUP_GUIDE_VISIBILITY_STORAGE_KEY)
  if (state === 'expanded' || state === 'collapsed') return state
  return 'auto'
}

export function useSetupGuidePreferences(userId?: number) {
  const state = useSyncExternalStore(
    subscribe,
    () => readSetupGuide(userId),
    () => 'auto'
  )

  useEffect(() => {
    if (!userId) return
    // Migrate legacy keys only after the account is known, outside render.
    for (const key of [
      SETUP_GUIDE_VISIBILITY_STORAGE_KEY,
      SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY,
    ]) {
      const previous = readGuidePreference(key)
      if (previous === null) continue
      const accountKey = `${key}:${userId}`
      if (readGuidePreference(accountKey) === null) {
        writeGuidePreference(accountKey, previous)
      }
      writeGuidePreference(key, null)
    }
  }, [userId])

  function setVisible(visible: boolean) {
    if (!userId) return
    writeGuidePreference(
      `${SETUP_GUIDE_NEVER_SHOW_STORAGE_KEY}:${userId}`,
      visible ? null : 'true'
    )
    if (visible) {
      writeGuidePreference(
        `${SETUP_GUIDE_VISIBILITY_STORAGE_KEY}:${userId}`,
        'expanded'
      )
    }
    window.dispatchEvent(new Event(changeEvent))
  }

  function setExpanded(expanded: boolean) {
    if (!userId) return
    writeGuidePreference(
      `${SETUP_GUIDE_VISIBILITY_STORAGE_KEY}:${userId}`,
      expanded ? 'expanded' : 'collapsed'
    )
    window.dispatchEvent(new Event(changeEvent))
  }

  return {
    visible: state !== 'hidden',
    expanded: state === 'auto' ? null : state === 'expanded',
    setVisible,
    setExpanded,
  }
}
