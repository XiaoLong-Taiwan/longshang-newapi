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
import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { DefaultHome } from '../components/default-home'
import { Features } from '../components/sections/features'
import { Hero } from '../components/sections/hero'
import { HowItWorks } from '../components/sections/how-it-works'
import { defaultHomeLayout } from '../lib/home-layout'

const access = { primary: null, pricing: false, docs: null }

function enableMotion() {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  Object.assign(media, { matches: false })
  vi.spyOn(window, 'matchMedia').mockReturnValue(media)
}

function mockViewport() {
  const enter = new Map<Element, () => void>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        enter.set(target, () =>
          this.callback(
            [{ target, isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          )
        )
      }
      unobserve(target: Element) {
        enter.delete(target)
      }
      disconnect() {}
    }
  )
  return enter
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('types the two title lines in order, then blinks one cursor without changing the accessible heading', () => {
  enableMotion()
  vi.useFakeTimers()
  render(<Hero layout={defaultHomeLayout} access={access} />)
  const name = 'One API gateway for your AI models'
  const title = screen.getByRole('heading', { level: 1, name })
  expect(screen.getByRole('region', { name })).toContainElement(title)
  expect(screen.getByText('_')).toHaveAttribute('aria-hidden', 'true')
  expect(screen.getByText('for your AI models')).toHaveClass('invisible')

  act(() => {
    vi.advanceTimersToNextTimer()
  })
  expect(screen.getByText('O')).toBeVisible()
  expect(screen.getByText('_')).not.toHaveClass('terminal-demo-blink')
  act(() => {
    vi.advanceTimersByTime(3000)
  })

  expect(title).toHaveAccessibleName(name)
  expect(screen.getByText('One API gateway')).toBeVisible()
  expect(screen.getByText('for your AI models')).toHaveClass('text-primary')
  expect(screen.getByText('_')).toHaveClass('terminal-demo-blink')
  expect(title.querySelector('.invisible')).toBeNull()
})

it('keeps combined characters intact and restarts only when the title changes', () => {
  enableMotion()
  vi.useFakeTimers()
  const layout = { ...defaultHomeLayout, title: '👩‍💻設計' }
  const view = render(<Hero layout={layout} access={access} />)
  act(() => {
    vi.advanceTimersToNextTimer()
  })
  expect(screen.getByText('👩‍💻')).toBeVisible()
  view.rerender(<Hero layout={{ ...layout }} access={access} />)
  act(() => {
    vi.advanceTimersToNextTimer()
  })
  expect(screen.getByText('👩‍💻設')).toBeVisible()
  view.rerender(<Hero layout={{ ...layout, title: '閘道' }} access={access} />)
  act(() => {
    vi.advanceTimersToNextTimer()
  })
  expect(screen.getByText('閘')).toBeVisible()
  expect(screen.queryByText(/👩‍💻/)).toBeNull()
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('shows the full title and cards immediately with reduced motion', () => {
  render(
    <>
      <Hero layout={defaultHomeLayout} access={access} />
      <Features />
    </>
  )
  expect(screen.getByText('One API gateway')).toBeVisible()
  expect(screen.getByText('for your AI models')).toBeVisible()
  expect(screen.queryByText('_')).toBeNull()
  expect(screen.getByText('High Performance').closest('.opacity-0')).toBeNull()
})

it('reveals cards in sequence on entry and keeps keyboard navigation visible', () => {
  enableMotion()
  const enter = mockViewport()
  render(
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
  const first = screen.getByText('High Performance').parentElement
  const second = screen.getByText('Transparent Billing').parentElement
  if (!first || !second) throw new Error('Missing feature cards')
  expect(first).toHaveClass('opacity-0')
  act(() => enter.get(first)?.())
  expect(first).toHaveClass('landing-animate-fade-up')
  expect(second).toHaveClass('opacity-0')
  act(() => enter.get(second)?.())
  expect(second).toHaveClass('landing-animate-fade-up')
  expect(Number.parseInt(second.style.animationDelay)).toBeGreaterThan(
    Number.parseInt(first.style.animationDelay || '0')
  )
  expect(enter.has(first)).toBe(false)
  const setup = screen.getByRole('link', { name: 'Configure' })
  expect(setup.closest('li')).toHaveClass('opacity-0')
  act(() => setup.focus())
  expect(setup.closest('li')).not.toHaveClass('opacity-0')
})

it('keeps content available without viewport observation', () => {
  enableMotion()
  vi.stubGlobal('IntersectionObserver', undefined)
  const view = render(<Features />)
  expect(view.container.querySelector('.opacity-0')).toBeNull()
})

it.each(['viewport', 'focus'])(
  'keeps the code sample anchor and loads its controls on %s',
  async (trigger) => {
    const client = new QueryClient()
    client.setQueryData(['status'], {
      server_address: 'https://gateway.example/',
    })
    const enter = mockViewport()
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
      const anchor =
        view.container.querySelector<HTMLElement>('#home-code-samples')
      if (!anchor) throw new Error('Missing code sample anchor')
      expect(anchor).toHaveAttribute('tabindex', '-1')
      expect(anchor).toContainElement(
        screen.getByRole('heading', { name: 'Code samples' })
      )
      expect(screen.queryByRole('tab', { name: /^curl$/i })).toBeNull()
      if (trigger === 'focus') {
        act(() => anchor.focus())
      } else {
        act(() => enter.get(anchor)?.())
      }
      expect(
        await screen.findByRole('tab', { name: /^curl$/i }, { timeout: 15_000 })
      ).toBeVisible()
      expect(view.container.querySelector('#home-code-samples')).toBe(anchor)
      if (trigger === 'focus') expect(anchor).toHaveFocus()
    } finally {
      view.unmount()
      client.clear()
    }
  }
)
