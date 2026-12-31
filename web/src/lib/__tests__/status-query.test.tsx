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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  homePageQueryOptions,
  useHomePageContent,
} from '@/features/home/hooks/use-home-page-content'
import { getInstallationStatus } from '@/features/setup/api'
import { useStatus } from '@/hooks/use-status'
import { api } from '@/lib/api'
import {
  getModuleAccessForGuard,
  type HeaderNavModule,
} from '@/lib/nav-modules'
import { preloadPublicPage } from '@/lib/preload-public-page'
import {
  STATUS_QUERY_KEY,
  STATUS_STORAGE_KEY,
  ensureStatus,
  statusQueryOptions,
} from '@/lib/status-query'
import { Route as HomeRoute } from '@/routes/index'
import { Route as RankingsRoute } from '@/routes/rankings/index'
import { useSystemConfigStore } from '@/stores/system-config-store'

/**
 * Guards the deduplication contract of the shared `['status']` query: several
 * independent consumers asking for status must cost one `/api/status` request.
 */

type ApiMethod = (url: string) => Promise<{ data: unknown }>
type MockableApi = { get: ApiMethod }

const apiClient = api as unknown as MockableApi
const originalGet = apiClient.get

let statusRequests: string[] = []
const queryClients: QueryClient[] = []

/** Count `/api/status` calls at the network boundary and serve `system_name`. */
function stubStatusEndpoint(systemName: string): void {
  apiClient.get = async (url) => {
    if (url !== '/api/status') throw new Error(`Unexpected GET ${url}`)
    statusRequests.push(url)
    return { data: { success: true, data: { system_name: systemName } } }
  }
}

function createQueryClient(): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClients.push(queryClient)
  return queryClient
}

function wrapper(queryClient: QueryClient) {
  return function QueryWrapper(props: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
  }
}

beforeEach(() => {
  statusRequests = []
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  queryClients.splice(0).forEach((client) => client.clear())
  apiClient.get = originalGet
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
})

describe('shared status query deduplication', () => {
  test('uses the in-memory status on mount and rerender without reading storage', () => {
    const client = createQueryClient()
    client.setQueryData(STATUS_QUERY_KEY, { system_name: 'live' })
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const hook = renderHook(() => useStatus(), { wrapper: wrapper(client) })
    hook.rerender()

    expect(hook.result.current.status?.system_name).toBe('live')
    expect(read).not.toHaveBeenCalledWith(STATUS_STORAGE_KEY)
  })

  test('shows a persisted snapshot on cold start while fetching current status', async () => {
    window.localStorage.setItem(
      STATUS_STORAGE_KEY,
      JSON.stringify({ system_name: 'snapshot' })
    )
    stubStatusEndpoint('live')
    const hook = renderHook(() => useStatus(), {
      wrapper: wrapper(createQueryClient()),
    })

    expect(hook.result.current.status?.system_name).toBe('snapshot')
    await waitFor(() =>
      expect(hook.result.current.status?.system_name).toBe('live')
    )
    expect(statusRequests).toEqual(['/api/status'])
  })

  test.each(['cold', 'stale'] as const)(
    'deduplicates %s cache requests across guards and hook consumers',
    async (cacheState) => {
      const queryClient = createQueryClient()
      if (cacheState === 'stale') {
        queryClient.setQueryData(
          STATUS_QUERY_KEY,
          {
            system_name: 'old',
            HeaderNavModules: { pricing: false, rankings: false },
          },
          { updatedAt: Date.now() - 600_000 }
        )
      }
      const status = {
        system_name: 'shared',
        HeaderNavModules: {
          pricing: { enabled: true, requireAuth: true },
          rankings: { enabled: true, requireAuth: false },
        },
      }
      let resolveStatus!: (value: { data: unknown }) => void
      const response = new Promise<{ data: unknown }>((resolve) => {
        resolveStatus = resolve
      })
      apiClient.get = (url) => {
        statusRequests.push(url)
        return response
      }
      let guardsResolved = false
      const guards = Promise.all([
        getModuleAccessForGuard(queryClient, 'pricing'),
        getModuleAccessForGuard(queryClient, 'rankings'),
      ]).then((result) => {
        guardsResolved = true
        return result
      })
      const hook = renderHook(() => useStatus(), {
        wrapper: wrapper(queryClient),
      })
      await waitFor(() => expect(statusRequests).toEqual(['/api/status']))
      expect(guardsResolved).toBe(false)
      resolveStatus({ data: { success: true, data: status } })
      expect(await guards).toEqual([
        { enabled: true, requireAuth: true },
        { enabled: true, requireAuth: false },
      ])
      await waitFor(() =>
        expect(hook.result.current.status?.system_name).toBe('shared')
      )
      expect(statusRequests).toHaveLength(1)
    }
  )

  test('resolves a later consumer from the warm cache without a second request', async () => {
    stubStatusEndpoint('warm')
    const queryClient = createQueryClient()

    await ensureStatus(queryClient)
    const second = await ensureStatus(queryClient)

    expect(second?.system_name).toBe('warm')
    expect(statusRequests).toHaveLength(1)
  })

  test('returns a stale entry immediately and refreshes it in the background', async () => {
    stubStatusEndpoint('refreshed')
    const queryClient = createQueryClient()
    const staleTime = statusQueryOptions.staleTime as number
    queryClient.setQueryData(
      STATUS_QUERY_KEY,
      { system_name: 'stale' },
      {
        updatedAt: Date.now() - staleTime - 1,
      }
    )

    const resolved = await ensureStatus(queryClient)

    expect(resolved?.system_name).toBe('stale')
    await waitFor(() => {
      expect(
        queryClient.getQueryData<Record<string, unknown>>(STATUS_QUERY_KEY)
          ?.system_name
      ).toBe('refreshed')
    })
    expect(statusRequests).toHaveLength(1)
  })
})

describe('module guard status freshness', () => {
  test.each([
    {
      module: 'pricing',
      before: { enabled: false, requireAuth: false },
      after: { enabled: true, requireAuth: false },
    },
    {
      module: 'rankings',
      before: { enabled: true, requireAuth: false },
      after: { enabled: false, requireAuth: false },
    },
    {
      module: 'pricing',
      before: { enabled: true, requireAuth: false },
      after: { enabled: true, requireAuth: true },
    },
    {
      module: 'rankings',
      before: { enabled: true, requireAuth: true },
      after: { enabled: true, requireAuth: false },
    },
  ])('uses refreshed $module access: $before -> $after', async (scenario) => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(
      STATUS_QUERY_KEY,
      { HeaderNavModules: { [scenario.module]: scenario.before } },
      { updatedAt: Date.now() - 600_000 }
    )
    apiClient.get = async () => ({
      data: {
        success: true,
        data: { HeaderNavModules: { [scenario.module]: scenario.after } },
      },
    })
    expect(
      await getModuleAccessForGuard(
        queryClient,
        scenario.module as HeaderNavModule
      )
    ).toEqual(scenario.after)
  })

  test('reuses fresh access but refreshes explicitly invalidated access', async () => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(STATUS_QUERY_KEY, {
      HeaderNavModules: { pricing: false },
    })
    stubStatusEndpoint('updated')
    expect(await getModuleAccessForGuard(queryClient, 'pricing')).toEqual({
      enabled: false,
      requireAuth: false,
    })
    expect(statusRequests).toHaveLength(0)
    await queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY })
    expect(await getModuleAccessForGuard(queryClient, 'pricing')).toEqual({
      enabled: true,
      requireAuth: false,
    })
    expect(statusRequests).toHaveLength(1)
  })

  test.each(['cold', 'stale'] as const)(
    'fails closed when a %s cache request fails',
    async (cacheState) => {
      const queryClient = createQueryClient()
      if (cacheState === 'stale') {
        queryClient.setQueryData(
          STATUS_QUERY_KEY,
          { HeaderNavModules: { pricing: true } },
          { updatedAt: Date.now() - 600_000 }
        )
      }
      apiClient.get = async () => {
        throw new Error('Status unavailable')
      }
      expect(await getModuleAccessForGuard(queryClient, 'pricing')).toEqual({
        enabled: false,
        requireAuth: true,
      })
    }
  )
})

test.each([
  ['/', 1],
  ['/about/', 1],
  ['/pricing/', 1],
  ['/channel-health/', 1],
  ['/rankings/', 1],
  ['/wallet', 0],
] as const)(
  'warming %s only loads the active public page code',
  (path, expected) => {
    const loaded: string[] = []
    const requests: string[] = []
    const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
      beforeLoad: () => {
        requests.push('setup')
      },
    })
    const pages = [
      '/',
      '/about/',
      '/pricing/',
      '/channel-health/',
      '/rankings/',
      '/wallet',
    ].map((page) =>
      createRoute({
        getParentRoute: () => root,
        path: page,
        component: lazyRouteComponent(async () => {
          loaded.push(page)
          return { default: () => null }
        }),
        loader: () => requests.push(page),
      })
    )
    const router = createRouter({
      routeTree: root.addChildren(pages),
      history: createMemoryHistory({ initialEntries: [path] }),
      context: { queryClient: createQueryClient() },
    })
    preloadPublicPage(router)
    expect(loaded).toEqual(expected ? [path] : [])
    expect(requests).toEqual([])
  }
)

test.each([
  [true, false, 1],
  [false, false, 0],
  [true, true, 0],
] as const)(
  'prefetches rankings after access checks (enabled=%s, protected=%s)',
  async (enabled, requireAuth, expected) => {
    const client = createQueryClient()
    client.setQueryData(STATUS_QUERY_KEY, {
      HeaderNavModules: { rankings: { enabled, requireAuth } },
    })
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ data: { success: true, data: {} } })
    const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
      beforeLoad: async ({ context }) => {
        await context.queryClient.ensureQueryData(statusQueryOptions)
      },
    })
    const rankings = createRoute({
      getParentRoute: () => root,
      path: '/rankings/',
      beforeLoad: RankingsRoute.options.beforeLoad,
      validateSearch: RankingsRoute.options.validateSearch,
    })
    const router = createRouter({
      routeTree: root.addChildren([
        rankings,
        createRoute({ getParentRoute: () => root, path: '/' }),
        createRoute({ getParentRoute: () => root, path: '/sign-in' }),
      ]),
      defaultPreloadStaleTime: 0,
      history: createMemoryHistory({
        initialEntries: ['/rankings?period=month'],
      }),
      context: { queryClient: client },
    })
    await router.preloadRoute({ to: '/rankings' })
    expect(get).not.toHaveBeenCalled()
    await router.load()
    expect(get).toHaveBeenCalledTimes(expected)
    if (expected) {
      expect(get).toHaveBeenCalledWith('/api/rankings', {
        params: { period: 'month' },
      })
    }
  }
)

test('refreshes home content on entry and return but not when following a home anchor', async () => {
  const client = createQueryClient()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: '# Latest home' },
  })
  client.setQueryData(STATUS_QUERY_KEY, { setup: true })
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: async ({ context }) => {
      await context.queryClient.ensureQueryData(statusQueryOptions)
    },
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    beforeLoad: HomeRoute.options.beforeLoad,
  })
  const other = createRoute({ getParentRoute: () => root, path: '/pricing' })
  const router = createRouter({
    routeTree: root.addChildren([home, other]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
    context: { queryClient: client },
  })
  await router.load()
  await router.navigate({ to: '/', hash: 'home-code-samples' })
  expect(get).toHaveBeenCalledTimes(1)
  await router.navigate({ to: '/pricing' })
  await router.navigate({ to: '/' })
  expect(get).toHaveBeenCalledTimes(2)
})

test('renders a completed home content request without fetching it twice on mount', async () => {
  const client = createQueryClient()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: '# Latest home' },
  })
  await client.prefetchQuery(homePageQueryOptions)
  const hook = renderHook(useHomePageContent, { wrapper: wrapper(client) })
  expect(hook.result.current.content).toBe('# Latest home')
  expect(get.mock.calls.map(([url]) => url)).toEqual(['/api/home_page_content'])
})

describe('installation status on entry', () => {
  test('uses fresh status shared with startup instead of a second setup request', async () => {
    const client = createQueryClient()
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { setup: true } },
    })
    const boot = client.ensureQueryData(statusQueryOptions)
    expect(await getInstallationStatus(client)).toBe(true)
    await boot
    expect(get.mock.calls.map(([url]) => url)).toEqual(['/api/status'])
  })

  test.each([{}, { setup: false }, { setup: 'true' }, null])(
    'checks the setup endpoint when live status %j does not confirm installation',
    async (status) => {
      const client = createQueryClient()
      client.setQueryData(STATUS_QUERY_KEY, { setup: true }, { updatedAt: 1 })
      const get = vi.spyOn(api, 'get')
      if (status === null) get.mockRejectedValueOnce(new Error('offline'))
      else get.mockResolvedValueOnce({ data: { success: true, data: status } })
      get.mockResolvedValueOnce({
        data: { success: true, data: { status: false } },
      })
      expect(await getInstallationStatus(client)).toBe(false)
      expect(get.mock.calls.map(([url]) => url)).toEqual([
        '/api/status',
        '/api/setup',
      ])
    }
  )
})
