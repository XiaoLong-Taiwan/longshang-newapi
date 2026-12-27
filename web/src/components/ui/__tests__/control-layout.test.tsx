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
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { Card, CardContent, CardHeader, CardTitle } from '../card'
import { Input } from '../input'
import { RadioGroup, RadioGroupItem } from '../radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../select'
import { Slider } from '../slider'
import { Spinner } from '../spinner'
import { Textarea } from '../textarea'

it('keeps editable and disabled fields inside a panel on the shared corner radius', () => {
  render(
    <Card>
      <CardHeader>
        <CardTitle>Preferences</CardTitle>
      </CardHeader>
      <CardContent>
        <Input aria-label='Name' />
        <Textarea aria-label='Description' />
        <Input aria-label='Managed value' disabled />
      </CardContent>
    </Card>
  )

  expect(
    screen.getByText('Preferences').closest('[data-slot=card]')
  ).toHaveClass('rounded-md')
  for (const label of ['Name', 'Description', 'Managed value']) {
    expect(screen.getByRole('textbox', { name: label })).toHaveClass(
      'rounded-md'
    )
  }
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
    target: { value: 'Production' },
  })
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue(
    'Production'
  )
  expect(screen.getByRole('textbox', { name: 'Managed value' })).toBeDisabled()
})

it('keeps the select trigger, popup and options on theme corners during keyboard selection', async () => {
  const user = userEvent.setup()
  render(
    <Select defaultValue='en' items={{ en: 'English', zh: 'Chinese' }}>
      <SelectTrigger aria-label='Language'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value='en'>English</SelectItem>
        <SelectItem value='zh'>Chinese</SelectItem>
      </SelectContent>
    </Select>
  )

  const trigger = screen.getByRole('combobox', { name: 'Language' })
  expect(trigger).toHaveClass('rounded-md')
  expect(trigger.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  await user.click(trigger)
  const list = screen.getByRole('listbox')
  expect(list.closest('[data-slot=select-content]')).toHaveClass('rounded-md')
  const selected = within(list).getByRole('option', { name: 'English' })
  expect(selected.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  for (const option of within(list).getAllByRole('option')) {
    expect(option).toHaveClass('rounded-md')
  }
  await user.keyboard('{ArrowDown}{Enter}')
  expect(trigger).toHaveTextContent('Chinese')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

it('announces a standalone spinner and hides decorative loading indicators', () => {
  const { rerender } = render(<Spinner />)
  const status = screen.getByRole('status', { name: 'Loading' })
  expect(status).toHaveClass('size-4', 'animate-spin')
  expect(status).toHaveAttribute('stroke', 'currentColor')

  rerender(
    <Spinner aria-hidden='true' className='size-3.5' strokeWidth={1.5} />
  )
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  const indicator = screen.getByRole('status', { hidden: true })
  expect(indicator).toHaveClass('size-3.5', 'animate-spin')
  expect(indicator).toHaveAttribute('stroke-width', '1.5')
})

it('keeps radio corners on the theme radius when keyboard navigation changes selection', async () => {
  const user = userEvent.setup()
  render(
    <RadioGroup defaultValue='compact' aria-label='Density'>
      <RadioGroupItem value='compact' aria-label='Compact' />
      <RadioGroupItem value='comfortable' aria-label='Comfortable' />
    </RadioGroup>
  )

  const compact = screen.getByRole('radio', { name: 'Compact' })
  const comfortable = screen.getByRole('radio', { name: 'Comfortable' })
  expect(compact).toHaveClass('rounded-md')
  expect(comfortable).toHaveClass('rounded-md')
  await user.tab()
  await user.keyboard('{ArrowDown}')
  expect(comfortable).toBeChecked()
  expect(compact).not.toBeChecked()
})

it('keeps the slider thumb and track on theme corners when its value changes', () => {
  const { container } = render(
    <Slider defaultValue={[25]} aria-label='Volume' />
  )
  const slider = screen.getByRole('slider', { hidden: true })
  expect(slider.closest('[data-slot=slider-thumb]')).toHaveClass('rounded-md')
  expect(container.querySelector('[data-slot=slider-track]')).toHaveClass(
    'rounded-md'
  )
  fireEvent.change(slider, { target: { value: '26' } })
  expect(slider).toHaveAttribute('aria-valuenow', '26')
})
