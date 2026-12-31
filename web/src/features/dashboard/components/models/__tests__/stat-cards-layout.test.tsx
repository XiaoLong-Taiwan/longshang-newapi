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
import { expect, it } from 'vitest'

import { LogStatCards } from '../log-stat-cards'

it('insets the statistics grid and gives each metric room around its content', () => {
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(
    <LogStatCards rows={[]} loading error={false} timeRangeMinutes={60} />
  )

  expect(container.firstElementChild).toHaveClass('p-2', 'sm:p-3', 'rounded-md')
  const metrics = container.querySelectorAll('[role=group]')
  expect(metrics.length).toBe(7)
  for (const metric of metrics) {
    expect(metric).toHaveClass('px-3', 'py-3', 'sm:px-4', 'sm:py-4')
  }
})
