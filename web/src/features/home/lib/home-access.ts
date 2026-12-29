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
import { useSidebarConfig } from '@/hooks/use-sidebar-config'
import { getDocsLink, parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import type { StatusData } from '@/lib/status-query'

const homeNavigation = [
  {
    title: '',
    items: ['/dashboard', '/keys', '/usage-logs', '/playground'].map((url) => ({
      title: url,
      url,
    })),
  },
]

export function useHomeConsoleLinks(status: StatusData | null | undefined) {
  const sidebar = useSidebarConfig(homeNavigation)
  const enabled = status && parseHeaderNavModulesFromStatus(status).console
  return new Set(
    enabled
      ? sidebar.flatMap((group) => group.items.map((item) => item.url))
      : []
  )
}

export function getHomeAccess(
  status: StatusData | null,
  authenticated: boolean
) {
  const modules = parseHeaderNavModulesFromStatus(status)
  const pricing =
    !!status &&
    modules.pricing.enabled &&
    (authenticated || !modules.pricing.requireAuth)

  let primary: '/dashboard' | '/sign-up' | '/sign-in' | null = null
  if (authenticated && modules.console) primary = '/dashboard'
  if (!authenticated && status) {
    primary = status.register_enabled === true ? '/sign-up' : '/sign-in'
  }

  return { primary, pricing, docs: getDocsLink(status) }
}

export type HomeAccess = ReturnType<typeof getHomeAccess>
