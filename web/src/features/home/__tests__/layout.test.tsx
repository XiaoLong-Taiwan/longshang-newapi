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
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { HeroTerminalDemo } from '../components/hero-terminal-demo'
import { Features } from '../components/sections/features'
import { Hero } from '../components/sections/hero'
import { HowItWorks } from '../components/sections/how-it-works'

it('keeps API example tabs, method badge and panel at the shared theme radius', () => {
  render(<HeroTerminalDemo />)
  for (const name of ['Chat', 'Responses', 'Claude', 'Gemini']) {
    expect(screen.getByRole('button', { name })).toHaveClass('rounded-md')
  }
  const method = screen.getByText('POST', {
    selector: 'span[class*="rounded-"]',
  })
  expect(method).toHaveClass('rounded-md')
  expect(method.parentElement?.parentElement).toHaveClass('rounded-md')
})

it('shows the documentation action with a visible background, border and shared theme corners', async () => {
  const client = new QueryClient()
  client.setQueryData(['status'], { docs_link: 'https://docs.newapi.pro' })
  const router = createRouter({
    routeTree: createRootRoute({ component: Hero }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  try {
    const docs = await screen.findByRole('button', { name: 'Docs' })
    expect(docs).toHaveClass('bg-card', 'border-border', 'rounded-md', 'h-12')
    expect(docs).toHaveAttribute('href', 'https://docs.newapi.pro')
    expect(screen.queryByText('Supported Applications')).not.toBeInTheDocument()
    expect(screen.queryByText('Cherry Studio')).not.toBeInTheDocument()
    expect(screen.queryByText('CC Switch')).not.toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('centers feature headings, descriptions and model capabilities', () => {
  const { container } = render(<Features />)
  expect(container.querySelector('section')).toHaveClass('text-center')
  for (const model of ['Claude', 'ChatGPT', 'Gemini', 'DeepSeek']) {
    expect(screen.getByRole('heading', { name: model })).toBeVisible()
  }
})

it('centers each setup step on mobile and desktop', () => {
  render(<HowItWorks />)
  const title = screen.getByRole('heading', { name: 'Configure' })
  expect(title.parentElement).toHaveClass('items-center', 'text-center')
})

it('lets model labels fit their text and wrap into centered rows on narrow screens', () => {
  render(<Features />)

  for (const model of ['Claude', 'ChatGPT', 'Gemini', 'DeepSeek']) {
    const label = screen.getByText(model, { selector: 'div' })
    expect(label).toHaveClass(
      'shrink-0',
      'max-w-full',
      '[overflow-wrap:anywhere]',
      'rounded-md'
    )
    expect(label.parentElement).toHaveClass(
      'flex',
      'flex-wrap',
      'justify-center'
    )
  }
})
