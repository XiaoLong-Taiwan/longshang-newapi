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
import { act, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { DeferredResponse } from '../deferred-response'

test('the first fragment stays readable while Markdown loads and the latest revision renders', async () => {
  const { rerender } = render(
    <DeferredResponse final={false}>**first**</DeferredResponse>
  )
  expect(screen.getByText('**first**')).toBeVisible()
  rerender(<DeferredResponse>**complete**</DeferredResponse>)
  await act(async () => {
    await import('../response')
  })
  expect(
    await screen.findByText('complete', { selector: 'strong' })
  ).toBeVisible()
  expect(screen.queryByText('**first**')).not.toBeInTheDocument()
})
