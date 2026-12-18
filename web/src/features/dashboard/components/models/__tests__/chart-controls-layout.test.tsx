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
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { ConsumptionDistributionChart } from '../consumption-distribution-chart'
import { ModelCharts } from '../model-charts'

// Canvas rendering is outside this loading-state controls test.
vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))

it.each([
  ['model calls', ModelCharts],
  ['consumption distribution', ConsumptionDistributionChart],
] as const)(
  'centers %s chart controls with equal vertical padding and shared theme corners',
  (_name, Chart) => {
    const container = document.createElement('div')
    container.innerHTML = renderToStaticMarkup(<Chart data={[]} loading />)
    const buttons = container.querySelectorAll('button')
    expect(buttons.length).toBeGreaterThan(1)
    const controls = buttons[0].parentElement
    expect(controls).toHaveClass(
      'items-center',
      'justify-center',
      'flex-wrap',
      'p-1',
      'rounded-md'
    )
    expect(controls?.parentElement).toHaveClass('gap-3')
    for (const button of buttons) {
      expect(button).toHaveClass('h-9', 'sm:h-8', 'rounded-md')
    }
  }
)
