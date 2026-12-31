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
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { FlowAnalytics } from '@/features/dashboard'
import { getFlowQuotaDates } from '@/features/dashboard/api'
import type { buildFlowSankeySpec } from '@/features/dashboard/lib/flow'

vi.mock('@/features/dashboard/api', () => ({ getFlowQuotaDates: vi.fn() }))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: () => {} },
}))
// Expose the chart's labels and highlighted nodes without a canvas renderer.
vi.mock('@visactor/react-vchart', () => ({
  VChart: (props: {
    spec: ReturnType<typeof buildFlowSankeySpec>
    onPointerDown: () => void
    onPointerTap: (event: unknown) => void
  }) => {
    const nodes: { key: string; name: string; highlighted?: boolean }[] =
      props.spec.data[0].values[0].nodes
    return (
      <canvas
        aria-label='Sankey'
        onPointerDown={props.onPointerDown}
        onPointerUp={() => props.onPointerTap({ datum: nodes[0] })}
      >
        {nodes.map((node) => {
          const Tag = node.highlighted ? 'mark' : 'span'
          return (
            <Tag key={node.key}>
              {node.name} {props.spec.label[1].formatMethod(node.name, node)}
            </Tag>
          )
        })}
      </canvas>
    )
  },
}))

const split = [
  { token_name: 'primary', use_group: 'vip', model_name: 'alpha', quota: 200 },
  {
    token_name: 'secondary',
    use_group: 'standard',
    model_name: 'beta',
    quota: 100,
  },
]

afterEach(() => {
  vi.restoreAllMocks()
})

async function renderFlow() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <FlowAnalytics />
    </QueryClientProvider>
  )
  await act(async () => {
    await vi.dynamicImportSettled()
  })
}

it('keeps the headings and graph in one scrollable region and lets users restore a hidden column', async () => {
  const user = userEvent.setup()
  vi.mocked(getFlowQuotaDates).mockResolvedValueOnce({
    success: true,
    data: [
      {
        token_name: 'primary',
        use_group: 'vip',
        model_name: 'example',
        quota: 100,
      },
    ],
  })
  await renderFlow()

  const region = await screen.findByRole('region', { name: 'Flow' })
  expect(region).toHaveClass('overflow-auto')
  expect(region).toHaveAttribute('tabindex', '0')
  expect(within(region).getByLabelText('Sankey')).toBeInTheDocument()
  const group = within(region).getByRole('button', {
    name: 'Group',
    pressed: true,
  })
  group.focus()
  await user.keyboard('{Enter}')
  expect(
    within(region).queryByRole('button', { name: 'Group' })
  ).not.toBeInTheDocument()
  expect(within(region).getAllByRole('button', { pressed: true })).toHaveLength(
    2
  )
  expect(within(region).getByRole('button', { name: 'Model' })).toBeDisabled()

  const hidden = screen.getByRole('button', { name: 'Group', pressed: false })
  expect(hidden).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(
    within(region).getByRole('button', { name: 'Group', pressed: true })
  ).toHaveFocus()
})

it('replaces a zero-width graph with the empty state until a metric has flow', async () => {
  const user = userEvent.setup()
  vi.mocked(getFlowQuotaDates).mockResolvedValueOnce({
    success: true,
    data: [
      {
        token_name: 'primary',
        use_group: 'vip',
        model_name: 'example',
        quota: 0,
        count: 3,
      },
    ],
  })
  await renderFlow()

  expect(await screen.findByText('No flow data available')).toBeVisible()
  expect(screen.queryByLabelText('Sankey')).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'By requests' }))
  expect(await screen.findByLabelText('Sankey')).toBeInTheDocument()
})

it('ignores a tap emitted after a scroll and highlights only the tapped path on the next press', async () => {
  vi.mocked(getFlowQuotaDates).mockResolvedValueOnce({
    success: true,
    data: split,
  })
  await renderFlow()
  const chart = await screen.findByLabelText('Sankey')
  fireEvent.pointerDown(chart)
  fireEvent.scroll(screen.getByRole('region', { name: 'Flow' }))
  fireEvent.pointerUp(chart)
  expect(within(chart).queryByRole('mark')).not.toBeInTheDocument()

  fireEvent.pointerDown(chart)
  fireEvent.pointerUp(chart)
  expect(
    within(chart)
      .getAllByRole('mark')
      .map((node) => node.textContent)
  ).toEqual(['alpha 66.67%', 'primary 66.67%', 'vip 66.67%'])
})

it('updates the share label when the interface language changes and falls back for invalid tags', async () => {
  vi.mocked(getFlowQuotaDates).mockResolvedValueOnce({
    success: true,
    data: split,
  })
  await renderFlow()
  const chart = await screen.findByLabelText('Sankey')
  const original = i18next.language
  try {
    for (const [language, expected] of [
      ['fr', '33,33\u00a0%'],
      ['zhTW', '33.33%'],
      ['ru', '33,33\u00a0%'],
      ['zhCN', '33.33%'],
      ['vi', '33,33%'],
      ['ja', '33.33%'],
      ['en', '33.33%'],
      ['not a language', '33.33%'],
    ]) {
      await act(async () => {
        await i18next.changeLanguage(language)
      })
      expect(chart.textContent).toContain(`beta ${expected}`)
    }
  } finally {
    await act(async () => {
      await i18next.changeLanguage(original)
    })
  }
})
