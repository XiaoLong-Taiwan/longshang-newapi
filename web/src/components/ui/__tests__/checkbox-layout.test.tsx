import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'

import { Checkbox } from '../checkbox'

afterEach(cleanup)

it('keeps a 24px square with 8px corners before and after selection', async () => {
  const user = userEvent.setup()
  render(<Checkbox aria-label='Select row' className='rounded-full' />)
  const checkbox = screen.getByRole('checkbox', { name: 'Select row' })

  expect(checkbox).not.toBeChecked()
  expect(checkbox).toHaveClass(
    'size-[24px]',
    'inline-flex',
    'align-middle',
    'rounded-md'
  )
  expect(checkbox).not.toHaveClass('rounded-full')
  await user.click(checkbox)
  expect(checkbox).toBeChecked()
  expect(checkbox).toHaveClass('size-[24px]', 'align-middle', 'rounded-md')
  await user.keyboard(' ')
  expect(checkbox).not.toBeChecked()
})

it('keeps partial and disabled selections at an 8px corner radius', () => {
  render(
    <>
      <Checkbox aria-label='Select all' indeterminate />
      <Checkbox aria-label='Unavailable row' checked disabled />
    </>
  )
  const partial = screen.getByRole('checkbox', { name: 'Select all' })
  expect(partial).toHaveAttribute('aria-checked', 'mixed')
  expect(partial).toHaveClass('size-[24px]', 'rounded-md')
  const disabled = screen.getByRole('checkbox', { name: 'Unavailable row' })
  expect(disabled).toHaveAttribute('aria-disabled', 'true')
  expect(disabled).toBeChecked()
  expect(disabled).toHaveClass('size-[24px]', 'rounded-md')
})
