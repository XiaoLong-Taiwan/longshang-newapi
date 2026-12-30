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
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { isHttpUrl } from '@/lib/content-format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getHomePageContent } from '../api'
import type { HomePageContentResult } from '../types'

const STORAGE_KEY = 'home_page_content'
export const homePageKey = [STORAGE_KEY] as const

function readCachedHome(): string | undefined {
  try {
    // An empty string means the built-in page was explicitly selected.
    return localStorage.getItem(STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

export function writeCachedHome(content: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, content)
  } catch {
    // Storage is optional in private windows and on devices with full quotas.
  }
}

async function loadHome(): Promise<string> {
  const response = requireServerSuccess(await getHomePageContent())
  const content = response.data ?? ''
  writeCachedHome(content)
  return content
}

export const homePageQueryOptions = queryOptions({
  queryKey: homePageKey,
  queryFn: loadHome,
  initialData: readCachedHome,
  initialDataUpdatedAt: 0,
  refetchOnWindowFocus: false,
  retry: false,
})

export function useHomePageContent(): HomePageContentResult {
  const { t } = useTranslation()
  const {
    data: content = '',
    isPending,
    error,
  } = useQuery({
    ...homePageQueryOptions,
    // The route refreshes on entry. Reuse a completed preload even when the
    // page bundle arrives after the response.
    refetchOnMount: (query) => query.state.dataUpdatedAt === 0,
  })

  useEffect(() => {
    if (error) handleServerError(error, t('Failed to load home page content'))
  }, [error, t])

  return { content, isLoaded: !isPending, isUrl: isHttpUrl(content) }
}
