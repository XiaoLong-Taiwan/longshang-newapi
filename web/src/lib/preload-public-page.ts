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

// Only warm the component for this URL. Running a navigation here would
// trigger the setup, session and route data loaders before languageReady.
export function preloadPublicPage(router: AnyRouter): void {
  const path = router.state.location.pathname
  if (
    path !== '/' &&
    path !== '/about' &&
    path !== '/about/' &&
    path !== '/privacy-policy' &&
    path !== '/user-agreement'
  ) {
    return
  }
  const route = router.routesById[path === '/about' ? '/about/' : path]
  if (route) {
    void router.loadRouteChunk(route)?.catch(() => {
      // The regular navigation owns retries and the route error UI.
    })
  }
}
