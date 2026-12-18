import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { SystemBrand } from '../system-brand'

it('shows the inline brand with a 28px logo and 16px title', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(STATUS_QUERY_KEY, { system_name: 'New API' })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <SystemBrand variant='inline' />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })

  try {
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    const brand = await screen.findByRole('link', { name: 'Go to home' })
    expect(brand).toHaveClass('h-9', 'text-base', 'rounded-[18px]')
    expect(screen.getByRole('img', { name: 'Logo' }).parentElement).toHaveClass(
      'size-7',
      'shrink-0',
      'rounded-[18px]'
    )
    expect(screen.getByText('New API')).toHaveClass('truncate')
  } finally {
    cleanup()
    client.clear()
  }
})
