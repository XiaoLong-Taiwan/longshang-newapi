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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { ModelCharts } from '../model-charts'

// Expose the series sent to the canvas without mounting VChart in jsdom.
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: () => {} },
}))
vi.mock('@visactor/react-vchart', () => ({
  VChart: ({ spec }: { spec: { type: string; yField: string } }) => (
    <output>
      {spec.type} {spec.yField}
    </output>
  ),
}))

it('centers both sets of chart controls with equal vertical padding and shared theme corners', () => {
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(<ModelCharts data={[]} loading />)
  const buttons = container.querySelectorAll('button')
  expect(buttons).toHaveLength(5)
  for (const button of buttons) {
    const controls = button.parentElement
    expect(controls).toHaveClass(
      'items-center',
      'justify-center',
      'flex-wrap',
      'p-1',
      'rounded-md'
    )
    expect(controls?.parentElement).toHaveClass('gap-3')
    expect(button).toHaveClass('h-9', 'sm:h-8', 'rounded-md')
  }
})

it('updates both charts from one dataset and keeps their selections independent', async () => {
  const user = userEvent.setup()
  const data = [
    { model_name: 'alpha', created_at: 1767225600, quota: 500000, count: 42 },
  ]
  const view = render(<ModelCharts data={data} />)
  expect(await screen.findByText('bar Usage')).toBeVisible()
  expect(screen.getByText('area Count')).toBeVisible()
  expect(screen.getByText(/(?:^|\s)42$/)).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Area Chart' }))
  expect(screen.getByText('area Usage')).toBeVisible()
  expect(screen.getByText('area Count')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Call Count Ranking' }))
  expect(screen.getByText('bar Count')).toBeVisible()
  expect(screen.getByText('area Usage')).toBeVisible()

  view.rerender(<ModelCharts data={data} loading />)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  view.rerender(<ModelCharts data={[]} />)
  expect(screen.getByText(/(?:^|\s)0$/)).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Area Chart', pressed: true })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Call Count Ranking', pressed: true })
  ).toBeVisible()
})
