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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { HomePageEditor } from '@/features/system-settings/general/home-page-editor'
import { api } from '@/lib/api'

import {
  defaultHomeLayout,
  localizedHomeLayout,
  parseHomePage,
  serializeHomeLayout,
} from '../lib/home-layout'

it('preserves raw custom home pages and protects incompatible or unsafe layouts', () => {
  for (const content of [
    '# Welcome',
    '<h1>Welcome</h1>',
    'https://www.example.com',
    '{"data":"custom"}',
  ]) {
    expect(parseHomePage(content)).toEqual({ mode: 'custom', content })
  }
  expect(serializeHomeLayout(defaultHomeLayout)).toBe('')
  expect(parseHomePage('')).toEqual({
    mode: 'layout',
    layout: defaultHomeLayout,
  })

  for (const invalid of [
    { version: 2 },
    { sections: ['hero', 'hero', ...defaultHomeLayout.sections.slice(2)] },
    { communityUrl: 'javascript:alert(1)' },
    { communityUrl: 'https://user:pass@example.com/' },
    { communityUrl: '//example.com' },
  ]) {
    expect(
      parseHomePage(JSON.stringify({ ...defaultHomeLayout, ...invalid }))
    ).toEqual({ mode: 'unsupported' })
  }
  expect(
    parseHomePage('{"kind":"modular-home","title":"<b>draft</b>"')
  ).toEqual({ mode: 'unsupported' })
})

it('previews edits in a visitor layout and applies a reversible draft without publishing', async () => {
  const client = new QueryClient()
  client.setQueryData(['status'], {
    register_enabled: true,
    HeaderNavModules: { pricing: { enabled: true, requireAuth: true } },
    uptime_kuma_enabled: false,
  })
  client.setQueryData(['notice'], { success: true, data: '' })
  const request = vi.spyOn(api, 'get')
  const apply = vi.fn<(value: string) => void>()
  const user = userEvent.setup()
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ['/'] }),
    routeTree: createRootRoute({
      component: () => (
        <HomePageEditor
          source={{ mode: 'custom', content: '# Original' }}
          onClose={() => {}}
          onApply={apply}
        />
      ),
    }),
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  try {
    expect(await screen.findByDisplayValue('# Original')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Modular home page' }))
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'My gateway' },
    })
    expect(
      await screen.findByRole('region', { name: 'My gateway' })
    ).toContainElement(screen.getByRole('heading', { name: 'My gateway' }))
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Preview width' }),
      '320'
    )
    expect(
      screen.getByRole('region', { name: 'Preview' }).firstElementChild
    ).toHaveStyle({ width: '320px' })
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Preview as' }),
      'member'
    )
    expect(
      await screen.findByRole('button', { name: 'Go to Dashboard' })
    ).toBeInTheDocument()
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Preview as' }),
      'visitor'
    )
    await user.click(screen.getByRole('button', { name: 'Move Statistics up' }))
    await user.click(screen.getByRole('switch', { name: 'Code samples' }))
    await waitFor(() =>
      expect(
        screen
          .getByRole('heading', { name: 'Three steps to get started' })
          .closest('section')
      ).toHaveClass('@container/steps')
    )
    expect(screen.queryByRole('heading', { name: 'Code samples' })).toBeNull()
    await user.click(screen.getByRole('switch', { name: 'Docs' }))
    fireEvent.change(
      screen.getByLabelText('Get Started', { selector: 'input' }),
      {
        target: { value: 'Create account' },
      }
    )
    const community = screen.getByLabelText('Public community URL')
    fireEvent.change(community, { target: { value: 'javascript:invalid' } })
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    fireEvent.change(community, {
      target: { value: 'https://community.example' },
    })
    await waitFor(() =>
      expect(
        document.querySelector('a[href="https://community.example"]')
      ).toBeInTheDocument()
    )
    expect(document.querySelector('a[href="/pricing"]')).toBeNull()

    await user.click(screen.getByRole('tab', { name: 'Custom Home Page' }))
    expect(screen.getByDisplayValue('# Original')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Modular home page' }))
    expect(apply).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    expect(apply).toHaveBeenCalledTimes(1)
    expect(parseHomePage(apply.mock.calls[0][0])).toMatchObject({
      mode: 'layout',
      layout: {
        title: 'My gateway',
        sections: ['stats', 'hero', ...defaultHomeLayout.sections.slice(2)],
        hidden: ['examples'],
        buttons: {
          register: { label: 'Create account' },
          docs: { enabled: false },
        },
        communityUrl: 'https://community.example',
      },
    })
    expect(request).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    request.mockRestore()
    client.clear()
  }
})

it('keeps language overrides through saving and falls back to original text in other languages', () => {
  const layout = {
    ...defaultHomeLayout,
    title: 'Original',
    translations: {
      zhTW: { title: '閘道', buttons: { register: '建立帳號' } },
      fr: { description: 'Bonjour' },
    },
  }
  const source = parseHomePage(serializeHomeLayout(layout))
  expect(source).toEqual({ mode: 'layout', layout })
  expect(localizedHomeLayout(layout, 'zh-TW')).toMatchObject({
    title: '閘道',
    buttons: { register: { label: '建立帳號', enabled: true } },
  })
  expect(localizedHomeLayout(layout, 'fr')).toMatchObject({
    title: 'Original',
    description: 'Bonjour',
  })
  expect(localizedHomeLayout(layout, 'vi').title).toBe('Original')
  expect(localizedHomeLayout(defaultHomeLayout, 'fr')).toEqual(
    defaultHomeLayout
  )
})
