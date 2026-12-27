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

it('keeps the home logo visible and hides the site name on phones or when it cannot fit', async () => {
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
    expect(brand).toHaveAttribute('href', '/')
    expect(brand).toHaveAttribute('title', 'New API')
    expect(brand).toHaveClass(
      'h-9',
      'min-w-10',
      'text-base',
      'rounded-md',
      'flex-wrap',
      'content-start',
      'overflow-clip'
    )
    expect(screen.getByRole('img', { name: 'Logo' }).parentElement).toHaveClass(
      'size-7',
      'shrink-0',
      'rounded-md'
    )
    const label = screen.getByText('New API')
    expect(label).toHaveClass('max-md:hidden', 'shrink-0', 'whitespace-nowrap')
    expect(label).not.toHaveClass('truncate')
  } finally {
    cleanup()
    client.clear()
  }
})
