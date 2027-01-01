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
import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { publicCatalogSearch } from '@/features/pricing/lib/catalog-search'
import { filterByTask } from '@/features/pricing/lib/catalog-tasks'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import { getSystemName } from '@/stores/system-config-store'

import { Home } from '..'
import { DefaultHome } from '../components/default-home'
import { CTA } from '../components/sections/cta'
import { Features } from '../components/sections/features'
import { HowItWorks } from '../components/sections/how-it-works'
import { useHomePageContent } from '../hooks'
import { getHomeAccess } from '../lib/home-access'
import { hasHomeExample } from '../lib/home-examples'
import {
  defaultHomeLayout,
  serializeHomeLayout,
  type HomeSection,
} from '../lib/home-layout'

const getAnimationsDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterAll(() => {
  if (getAnimationsDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      getAnimationsDescriptor
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the home sample on gpt-6.3-astra when switching languages and protocols', async () => {
  const user = userEvent.setup()
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined)
  const client = new QueryClient()
  client.setQueryData(['status'], {
    server_address: 'https://gateway.example/api/',
  })
  const request = vi.spyOn(api, 'get')
  const layout = {
    ...defaultHomeLayout,
    hidden: defaultHomeLayout.sections.filter(
      (section) => section !== 'examples'
    ),
  }
  const view = render(
    <QueryClientProvider client={client}>
      <DefaultHome authenticated={false} layout={layout} />
    </QueryClientProvider>
  )
  try {
    expect(
      await screen.findByText(
        'gpt-6.3-astra',
        { selector: 'code' },
        { timeout: 45_000 }
      )
    ).toBeVisible()
    expect(request).not.toHaveBeenCalledWith('/api/pricing')
    expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'OPENAI' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.getByRole('tab', { name: 'OPENAI-RESPONSE' })).toBeVisible()
    for (const [name, snippet] of [
      ['CURL', 'curl https://gateway.example/api/v1/chat/completions'],
      ['PYTHON', 'base_url="https://gateway.example/api/v1"'],
      ['TYPESCRIPT', "baseURL: 'https://gateway.example/api/v1'"],
      ['JAVASCRIPT', "fetch('https://gateway.example/api/v1/chat/completions'"],
    ]) {
      const tab = screen.getByRole('tab', { name })
      expect(tab).toHaveClass('rounded-md')
      await user.click(tab)
      await user.click(
        screen.getByRole('button', { name: /Copy code|Copied!/ })
      )
      expect(write).toHaveBeenLastCalledWith(expect.stringContaining(snippet))
      expect(write.mock.lastCall?.[0]).toContain('gpt-6.3-astra')
      expect(write.mock.lastCall?.[0]).not.toContain('temperature')
    }
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'API protocol' }),
      'openai-response'
    )
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Code language' }),
      'curl'
    )
    expect(
      screen.getByRole('combobox', { name: 'API protocol' })
    ).toHaveDisplayValue('OPENAI-RESPONSE')
    expect(
      screen.getByRole('combobox', { name: 'Code language' })
    ).toHaveDisplayValue('CURL')
    await user.click(screen.getByRole('button', { name: /Copy code|Copied!/ }))
    expect(write.mock.lastCall?.[0]).toContain(
      'curl https://gateway.example/api/v1/responses'
    )
    expect(write.mock.lastCall?.[0]).toContain('"model": "gpt-6.3-astra"')
    expect(write.mock.lastCall?.[0]).toContain('"input":')

    const reader = new FileReader()
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, {
        createObjectURL: (blob: Blob) => {
          reader.readAsText(blob)
          return 'blob:sample'
        },
        revokeObjectURL: vi.fn(),
      })
    )
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
      () => undefined
    )
    await user.click(screen.getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(reader.result).toBe(write.mock.lastCall?.[0]))
  } finally {
    view.unmount()
    client.clear()
  }
})

it('gates actions until status resolves and respects configured destinations', () => {
  expect(getHomeAccess(null, false)).toEqual({
    primary: null,
    pricing: false,
    docs: null,
  })
  expect(
    getHomeAccess(
      {
        register_enabled: true,
        docs_link: 'javascript:alert(1)',
        HeaderNavModules: '{"pricing":false}',
      },
      false
    )
  ).toEqual({ primary: '/sign-up', pricing: false, docs: null })
  expect(
    getHomeAccess(
      {
        docs_link: 'https://docs.example',
        HeaderNavModules: {
          docs: false,
          pricing: { enabled: true, requireAuth: true },
        },
      },
      true
    )
  ).toEqual({ primary: '/dashboard', pricing: true, docs: null })
})

it('fills the first viewport without clipping a long custom title or moving the footer into the hero', async () => {
  const title = 'Gateway'.repeat(20)
  const content = serializeHomeLayout({
    ...defaultHomeLayout,
    title,
    hidden: defaultHomeLayout.sections.filter((section) => section !== 'hero'),
  })
  const client = new QueryClient()
  client.setQueryData(['status'], {})
  client.setQueryData(['notice'], { success: true, data: '' })
  client.setQueryData(['home_page_content'], content)
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: content },
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: Home }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  try {
    const heading = await screen.findByRole('heading', {
      name: title,
      level: 1,
    })
    const hero = screen.getByRole('region', { name: title })
    expect(hero).not.toHaveTextContent(getSystemName())
    expect(heading).toHaveClass('[overflow-wrap:anywhere]', 'text-balance')
    expect(hero).toHaveClass('min-h-dvh', 'w-full')
    expect(hero).not.toHaveClass('h-dvh')
    expect(hero.closest('.public-page-frame')).toBeNull()
    expect(hero.querySelector('a[href="#home-details"]')).toBeNull()
    const landscape = hero.querySelector('.home-landscape')
    expect(landscape).toHaveAttribute('aria-hidden', 'true')
    expect(landscape).toHaveClass('absolute', 'inset-0', 'bg-cover')
    const main = screen.getByRole('main')
    expect(main).toHaveClass('grow')
    expect(main).not.toHaveClass('pt-20')
    expect(main).not.toHaveClass('lg:pt-24')
    const page = main.closest('.min-h-dvh')
    expect(page).toHaveClass('flex', 'flex-col')
    const footer = screen.getByRole('contentinfo')
    expect(page).toContainElement(footer)
    expect(hero).not.toContainElement(footer)
    for (const frame of [
      screen.getByRole('banner').firstElementChild,
      heading.closest('.public-page-frame'),
      footer.firstElementChild,
    ]) {
      expect(frame).toHaveClass('public-page-frame')
      expect(frame).not.toHaveClass('max-w-7xl')
      expect(frame).not.toHaveClass('px-3')
      expect(frame).not.toHaveClass('sm:px-6')
    }
  } finally {
    view.unmount()
    client.clear()
  }
})

async function renderHomeSections(visible: HomeSection[], preview = false) {
  const client = new QueryClient()
  onTestFinished(() => client.clear())
  client.setQueryData(['status'], { HeaderNavModules: { pricing: false } })
  const hidden = defaultHomeLayout.sections.filter(
    (section) => !visible.includes(section)
  )
  const layout = {
    ...defaultHomeLayout,
    sections: [...visible, ...hidden],
    hidden,
  }
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ['/'] }),
    routeTree: createRootRoute({
      component: () => (
        <DefaultHome authenticated={false} layout={layout} preview={preview} />
      ),
    }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return screen.findByRole('region', {
    name: 'One API gateway for your AI models',
  })
}

it('keeps the hero headline balanced and respects the site font preference', async () => {
  await renderHomeSections(['hero', 'stats'])
  const heading = screen.getByRole('heading', {
    level: 1,
    name: 'One API gateway for your AI models',
  })
  expect(heading).toHaveClass(
    'font-public-sans',
    'in-data-[theme-font=serif]:font-serif'
  )
  expect(heading).toHaveClass('font-bold', 'tracking-tight', 'text-balance')
})

it('shows a borderless scroll hint linking to the focusable content below the banner', async () => {
  const hero = await renderHomeSections(['hero', 'stats'])
  const more = screen.getByRole('button', { name: 'Scroll down' })
  expect(hero).toContainElement(more)
  expect(more).toHaveTextContent('Scroll down')
  expect(more).toHaveAttribute('href', '#home-details')
  expect(more).toHaveClass('min-h-11', 'whitespace-normal', 'flex-col')
  expect(more).toHaveClass('border-0', 'bg-transparent')
  const arrow = more.querySelector('svg')
  expect(arrow).toHaveAttribute('aria-hidden', 'true')
  expect(arrow).toHaveClass(
    /^motion-safe:animate-\[home-scroll-float_.*_infinite\]$/
  )
  expect(more).not.toHaveClass(/animate-/)
  const details = screen
    .getByText('Site API')
    .closest<HTMLElement>('.public-page-frame')
  expect(details).toHaveAttribute('id', 'home-details')
  expect(details).toHaveAttribute('tabindex', '-1')
  expect(hero).not.toContainElement(details)
})

it('omits the scroll button when the only following section is a disabled catalog', async () => {
  const hero = await renderHomeSections(['hero', 'models'])
  expect(hero).toHaveClass('min-h-dvh')
  expect(screen.queryByRole('button', { name: 'Scroll down' })).toBeNull()
})

it('keeps header clearance and a compact banner when statistics are ordered first', async () => {
  const hero = await renderHomeSections(['stats', 'hero'])
  const stats = screen.getByText('Site API')
  expect(stats).toAppearBefore(hero)
  expect(stats.closest('.public-page-frame')).toHaveClass('pt-20', 'lg:pt-24')
  expect(hero).not.toHaveClass('min-h-dvh')
  expect(hero).toHaveClass('rounded-md')
})

it('keeps the draft banner inside the editor preview at any viewport height', async () => {
  const hero = await renderHomeSections(['hero', 'stats'], true)
  expect(hero.closest('.public-page-frame')).toBeInTheDocument()
  expect(hero).not.toHaveClass('min-h-dvh')
  expect(screen.queryByRole('button', { name: 'Scroll down' })).toBeNull()
})

it('keeps the signup prompt compact and its actions easy to tap on narrow screens', async () => {
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ['/'] }),
    routeTree: createRootRoute({
      component: () => (
        <CTA
          access={{ primary: '/sign-up', pricing: true, docs: null }}
          layout={defaultHomeLayout}
        />
      ),
    }),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const title = await screen.findByRole('heading', { level: 2 })
  expect(title).toHaveClass('text-base', '@4xl/cta:text-lg', 'text-balance')
  expect(title.closest('section')).toHaveClass('py-2')
  expect(title.parentElement).toHaveClass(
    'p-4',
    'text-center',
    '@4xl/cta:flex',
    '@4xl/cta:items-center'
  )
  for (const name of ['Get Started', 'View Pricing']) {
    expect(screen.getByRole('button', { name })).toHaveClass(
      'min-h-11',
      'whitespace-normal'
    )
  }
})

it('hides registration and private catalog data, even when prices are cached', async () => {
  const client = new QueryClient()
  client.setQueryData(['status'], {
    docs_link: 'https://docs.newapi.pro',
    register_enabled: false,
    HeaderNavModules: {
      pricing: { enabled: true, requireAuth: true },
      groupHealth: false,
    },
    uptime_kuma_enabled: false,
  })
  client.setQueryData(['notice'], {
    success: true,
    data: 'Planned maintenance',
  })
  client.setQueryData(['pricing'], {
    success: true,
    data: [{ model_name: 'restricted-model' }],
    vendors: [],
  })
  const request = vi.spyOn(api, 'get')
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <DefaultHome authenticated={false} />,
    }),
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
    const name = 'One API gateway for your AI models'
    const hero = screen.getByRole('region', { name })
    const title = screen.getByRole('heading', { name, level: 1 })
    expect(hero).toContainElement(title)
    expect(hero).toHaveClass('@container/hero', 'min-h-dvh')
    expect(hero).not.toHaveClass('rounded-md')
    expect(title).toHaveClass('[overflow-wrap:anywhere]')
    expect(hero.querySelector('a[href="/sign-in"]')).toHaveClass(
      'rounded-md',
      'whitespace-normal'
    )
    expect(docs).toHaveClass('min-h-11', 'whitespace-normal')
    expect(docs).toHaveAttribute('href', 'https://docs.newapi.pro')
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/sign-in'
    )
    expect(screen.queryByText('Get Started')).not.toBeInTheDocument()
    expect(screen.queryByText('View Pricing')).not.toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.getByText('Planned maintenance')).toBeInTheDocument()
    expect(
      await screen.findByText('gpt-6.3-astra', { selector: 'code' })
    ).toBeInTheDocument()
    const guide = screen
      .getByRole('heading', {
        name: 'Three steps to get started',
      })
      .closest('section')
    expect(guide).toHaveClass('@container/guide')
    expect(guide).toContainElement(
      screen.getByRole('heading', { name: 'Code samples' })
    )
    for (const name of ['Three steps to get started', 'Code samples']) {
      expect(screen.getByRole('heading', { name }).parentElement).toHaveClass(
        'max-lg:px-3'
      )
    }
    expect(view.container).not.toHaveTextContent('restricted-model')
    expect(request).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('shows models and providers only from the visible catalog in recommended order', async () => {
  const user = userEvent.setup()
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined)
  const client = new QueryClient()
  client.setQueryData(['status'], {
    uptime_kuma_enabled: true,
    HeaderNavModules: { groupHealth: true },
    server_address: 'https://gateway.example/relay/?ignored=true',
  })
  client.setQueryData(['group-health'], {
    as_of: 1_700_000_000,
    groups: [
      { name: 'offline', status: 'down' },
      { name: 'ok', status: 'up', latency_ms: 200 },
    ],
  })
  client.setQueryData(
    ['uptime', 'status'],
    [
      {
        categoryName: 'Public',
        monitors: [
          { name: 'Chat', status: 1 },
          { name: 'Images', status: 3 },
        ],
      },
    ]
  )
  client.setQueryData(['notice'], { success: true, data: '' })
  client.setQueryData(['pricing'], {
    success: true,
    data: ['small', 'compact', 'vision', 'large'].map((model_name, index) => ({
      model_name,
      vendor_id: index === 1 ? 3 : 1,
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 2,
      enable_groups: ['default'],
      capabilities: index === 2 ? ['vision'] : [],
      supported_endpoint_types: index === 2 ? ['openai'] : [],
    })),
    supported_endpoint: {
      openai: { path: '/v1/chat/completions', method: 'POST' },
    },
    vendors: [
      { id: 1, name: 'public' },
      { id: 2, name: 'unused' },
      { id: 3, name: 'Other Provider' },
    ],
    model_order: { recommended: ['vision', 'small', 'large'] },
  })
  const request = vi.spyOn(api, 'get')
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <DefaultHome authenticated={false} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  try {
    expect(
      await screen.findByText('vision', { selector: 'h3' }, { timeout: 45_000 })
    ).toBeInTheDocument()
    const stats = screen.getByText('Site API').closest('section')
    expect(stats).not.toHaveTextContent(/Online groups:|Offline groups:/)
    expect(stats).not.toHaveTextContent(/Last updated|Waiting for fresh checks/)
    expect(screen.queryByText('How to connect')).toBeNull()
    expect(screen.getByText('Providers').nextElementSibling).toHaveTextContent(
      '2'
    )
    expect(screen.getByText('Models').nextElementSibling).toHaveTextContent('4')
    expect(
      screen.getByText('Monitors online').nextElementSibling
    ).toHaveTextContent('1 / 2')
    expect(screen.getByRole('img', { name: 'Maintenance' })).toBeInTheDocument()
    expect(
      screen
        .getByRole('heading', { name: 'Updates and support' })
        .closest('section')
    ).toHaveClass(
      '[&_[data-slot=scroll-area]]:h-auto',
      'md:[&_[data-slot=scroll-area-viewport]]:max-h-72'
    )
    expect(
      screen.queryByRole('heading', { name: 'compact' })
    ).not.toBeInTheDocument()
    expect(screen.getByText('Vision')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Details vision' })).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'View example vision' })
    ).toHaveAttribute('href', '/pricing/vision?tab=api')
    expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull()
    expect(
      await screen.findByText('gpt-6.3-astra', { selector: 'code' })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Copy model name vision' })
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Copy API URL' }))
    expect(write).toHaveBeenCalledWith('https://gateway.example/relay/v1')
    expect(screen.queryByText('unused')).not.toBeInTheDocument()
    const input = screen.getByRole('searchbox', { name: 'Search models' })
    const controls = screen.getByRole('heading', {
      name: 'Recommended models',
    }).parentElement
    expect(controls).toHaveClass('max-lg:px-3')
    expect(controls).toContainElement(input)
    const task = screen.getByRole('combobox', { name: 'Task type' })
    expect(task).toHaveDisplayValue('All tasks')
    expect(task.parentElement).toHaveClass('max-lg:mx-3')
    expect(task.parentElement).not.toHaveClass('mx-3')
    const providers = screen.getByRole('button', {
      name: 'All Vendors',
    }).parentElement
    expect(providers).toHaveClass('max-lg:px-3')
    expect(providers).not.toHaveClass('p-1')
    expect(
      screen.getByRole('heading', { name: 'Updates and support' })
    ).toHaveClass('max-lg:px-3')
    await user.keyboard('{Control>}k{/Control}')
    expect(input).not.toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByRole('heading', { name: 'compact' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()

    await user.type(input, '  OthER  ')
    expect(screen.getByRole('heading', { name: 'compact' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'vision' })).toBeNull()
    const provider = screen.getByRole('button', { name: 'public' })
    await user.click(provider)
    expect(provider).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('No models found')).toBeVisible()
    const longName = 'long-model-name-'.repeat(8)
    fireEvent.change(input, { target: { value: longName } })
    expect(screen.getByText(longName, { exact: false })).toHaveClass(
      'w-full',
      '[overflow-wrap:anywhere]'
    )
    await user.click(screen.getByRole('button', { name: 'Clear all filters' }))
    expect(input).toHaveValue('')
    expect(screen.getByRole('heading', { name: 'vision' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'compact' })).toBeNull()

    await user.type(input, 'COMPACT')
    expect(screen.getByRole('heading', { name: 'compact' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    await user.click(screen.getByRole('button', { name: 'Other Provider' }))
    expect(screen.getByRole('heading', { name: 'compact' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'vision' })).toBeNull()
    const allMatches = screen.getByRole('button', {
      name: 'View all matching models',
    })
    expect(allMatches.getAttribute('href')).toContain('vendor=Other')
    expect(request).not.toHaveBeenCalledWith(
      '/api/perf-metrics/summary',
      expect.anything()
    )
  } finally {
    view.unmount()
    client.clear()
  }
})

it('keeps the standard getting-started steps for admins without a guide switch or group status requests', async () => {
  const client = new QueryClient()
  client.setQueryData(['status'], {
    HeaderNavModules: { console: true, pricing: false, groupHealth: true },
  })
  const request = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { groups: [] } },
  })
  const layout = {
    ...defaultHomeLayout,
    hidden: defaultHomeLayout.sections.filter(
      (section) => section !== 'stats' && section !== 'steps'
    ),
  }
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <DefaultHome authenticated layout={layout} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const previous = useAuthStore.getState()
  previous.auth.setUser({ id: 1, username: 'admin', role: ROLE.SUPER_ADMIN })
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  try {
    expect(
      await screen.findByRole('heading', { name: 'API Keys' })
    ).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Playground' })).toBeVisible()
    expect(
      screen.queryByRole('button', {
        name: /Administrator guide|Developer guide/,
      })
    ).toBeNull()
    expect(request).not.toHaveBeenCalledWith('/api/group-health')
  } finally {
    view.unmount()
    useAuthStore.setState(previous, true)
    client.clear()
  }
})

it('fills the desktop column beside code samples with three keyboard-accessible steps', async () => {
  const user = userEvent.setup()
  const steps = [
    { label: 'Search models', description: 'Pick a model', href: '#models' },
    { label: 'API Keys', description: 'Create a key', href: '#keys' },
    { label: 'Connect', description: 'Run the sample', href: '#sample' },
  ]
  render(
    <HowItWorks steps={steps}>
      <pre id='sample'>curl</pre>
    </HowItWorks>
  )

  const list = screen.getByRole('list')
  expect(list).toHaveClass('@4xl/guide:flex-1', '@4xl/guide:auto-rows-fr')
  expect(list.closest('section')?.firstElementChild).toHaveClass(
    'grid-cols-1',
    'items-stretch',
    /^@4xl\/guide:grid-cols-/
  )
  for (const step of steps) {
    const link = screen.getByRole('link', { name: step.label })
    expect(link).toHaveAttribute('href', step.href)
    expect(link).toHaveClass('w-full', 'h-full')
    expect(link).toHaveAccessibleDescription(step.description)
    const description = screen.getByText(step.description)
    expect(link).toContainElement(description)
    expect(description).toHaveClass('line-clamp-none', 'text-balance')
    await user.tab()
    expect(link).toHaveFocus()
  }
})

it('places a shorter guide above the sample without reserving a third column', () => {
  render(
    <HowItWorks
      steps={[
        { label: 'Read', description: 'Read the docs', href: '#docs' },
        { label: 'Connect', description: 'Run the sample', href: '#sample' },
      ]}
    >
      <pre id='sample'>curl</pre>
    </HowItWorks>
  )
  const list = screen.getByRole('list')
  expect(list.closest('section')).toHaveClass('@container/steps')
  expect(list).toHaveClass(
    '@3xl/steps:grid-flow-col',
    '@3xl/steps:auto-cols-fr'
  )
  expect(list).toAppearBefore(screen.getByText('curl'))
})

it('centers feature headings and setup steps without fixed model claims', () => {
  const { container } = render(
    <>
      <Features />
      <HowItWorks
        steps={[
          {
            label: 'Configure',
            description: 'Set up the client',
            href: '#setup',
          },
        ]}
      />
    </>
  )
  expect(container.querySelector('section')).toHaveClass('text-center')
  expect(
    screen.getByRole('heading', {
      name: /^Built for developers\s*designed for scale$/,
    })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Developer Friendly' })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Configure' }).closest('ol')
      ?.parentElement
  ).toHaveClass('text-center')
  expect(screen.getByRole('list')).not.toHaveClass('@4xl/guide:flex-1')
})

it.each(['', '# Cached', 'https://home.example'])(
  'shows cached %j immediately while refreshing',
  async (cached) => {
    const client = new QueryClient()
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => cached, setItem })
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: { success: true, data: 'Updated' },
    })
    const hook = renderHook(useHomePageContent, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
    try {
      expect(hook.result.current).toEqual({
        content: cached,
        isLoaded: true,
        isUrl: cached.startsWith('https:'),
      })
      await waitFor(() => expect(hook.result.current.content).toBe('Updated'))
      expect(setItem).toHaveBeenCalledWith('home_page_content', 'Updated')
    } finally {
      hook.unmount()
      client.clear()
    }
  }
)

it('still shows refreshed content when browser storage is blocked', async () => {
  const client = new QueryClient()
  const blocked = () => {
    throw new Error('Storage unavailable')
  }
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
  vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: { success: true, data: '# Fresh' },
  })
  const hook = renderHook(useHomePageContent, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  try {
    await waitFor(() =>
      expect(hook.result.current).toEqual({
        content: '# Fresh',
        isLoaded: true,
        isUrl: false,
      })
    )
  } finally {
    hook.unmount()
    client.clear()
  }
})

it('links only models with a supported example and keeps unrecognized input out of public URLs', () => {
  const endpoints = {
    openai: { path: '/v1/chat/completions' },
    wrong: { path: '/v1/other' },
  }
  const models = Array.from({ length: 8 }, (_, id) => ({
    model_name: `text-${id}`,
    supported_endpoint_types: id === 6 ? ['wrong', 'openai'] : ['wrong'],
    id,
    model_ratio: 1,
    completion_ratio: 1,
    quota_type: 0,
    enable_groups: ['default'],
    tags: id === 6 ? 'coding' : '',
  }))
  expect(models.filter((model) => hasHomeExample(model, endpoints))).toEqual([
    models[6],
  ])
  expect(hasHomeExample(models[6], undefined)).toBe(false)
  expect(
    hasHomeExample({ ...models[6], model_name: 'bad name' }, endpoints)
  ).toBe(false)
  expect(filterByTask(models, 'code').map((m) => m.model_name)).toEqual([
    'text-6',
  ])
  expect(filterByTask(models, 'image')).toEqual([])
  expect(publicCatalogSearch('text-6', models)).toBe('text-6')
  expect(publicCatalogSearch('sk-private-key', models)).toBeUndefined()
  expect(publicCatalogSearch('not-a-model', models)).toBeUndefined()
})
