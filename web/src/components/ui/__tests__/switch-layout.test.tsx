import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'

import { Switch } from '../switch'

afterEach(cleanup)

it.each(['default', 'sm'] as const)(
  'keeps the %s switch track and thumb at an 8px radius when toggled',
  async (size) => {
    const user = userEvent.setup()
    render(
      <Switch
        size={size}
        aria-label='Enable feature'
        className='rounded-full'
      />
    )
    const control = screen.getByRole('switch', { name: 'Enable feature' })
    const thumb = control.querySelector('[data-slot=switch-thumb]')

    expect(control).not.toBeChecked()
    expect(control).toHaveClass('rounded-[8px]')
    expect(control).not.toHaveClass('rounded-full')
    expect(thumb).toHaveClass('rounded-[8px]')
    expect(control).toHaveClass(
      'data-[size=default]:h-6',
      'data-[size=default]:w-11',
      'data-[size=sm]:h-[22px]',
      'data-[size=sm]:w-10'
    )
    expect(thumb).toHaveClass(
      'group-data-[size=default]/switch:size-5',
      'group-data-[size=sm]/switch:size-[18px]',
      'group-data-[size=default]/switch:data-checked:translate-x-[calc(100%+2px)]',
      'group-data-[size=sm]/switch:data-checked:translate-x-[calc(100%+2px)]'
    )

    await user.click(control)

    expect(control).toBeChecked()
    expect(control).toHaveClass('rounded-[8px]')
    expect(thumb).toHaveClass('rounded-[8px]')
  }
)
