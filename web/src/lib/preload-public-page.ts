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
import type { AnyRouter } from '@tanstack/react-router'

const publicPages = new Set([
  '/',
  '/about/',
  '/privacy-policy',
  '/user-agreement',
  '/pricing/',
  '/pricing/$modelId/',
  '/rankings/',
  '/channel-health/',
])

// Match the URL without running loaders or guards. Only the selected page's
// code can run in parallel with translation and public status downloads.
export function preloadPublicPage(router: AnyRouter): void {
  const [, , route] = router.getMatchedRoutes(router.state.location.pathname)
  if (!route || !publicPages.has(route.id)) return
  void router.loadRouteChunk(route)?.catch(() => {
    // The regular navigation owns retries and the route error UI.
  })
}
