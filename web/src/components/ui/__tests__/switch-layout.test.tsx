import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'

import { Switch } from '../switch'

afterEach(cleanup)

it.each(['default', 'sm'] as const)(
  'keeps the %s switch track and thumb at the shared theme radius when toggled',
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
    expect(control).toHaveClass('rounded-md')
    expect(control).not.toHaveClass('rounded-full')
    expect(thumb).toHaveClass('rounded-md')

    await user.click(control)

    expect(control).toBeChecked()
    expect(control).toHaveClass('rounded-md')
    expect(thumb).toHaveClass('rounded-md')
  }
)
