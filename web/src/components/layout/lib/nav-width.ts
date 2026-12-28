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
/** Keep the current page visible, then spend the remaining space in menu order. */
export function visibleLinks(
  widths: number[],
  available: number,
  active: number,
  moreWidth: number
) {
  const order = widths.map((_, index) => index)
  if (!available || widths.reduce((a, b) => a + b, 0) <= available) return order
  let space = available - moreWidth
  const result: number[] = []
  if (active >= 0 && active < widths.length) {
    order.unshift(...order.splice(active, 1))
  }
  for (const i of order) {
    if (widths[i] > space) continue
    result.push(i)
    space -= widths[i]
  }
  return result.sort((a, b) => a - b)
}
