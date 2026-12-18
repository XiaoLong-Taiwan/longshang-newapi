import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { Badge } from '../badge'

it.each(['default', 'secondary', 'outline'] as const)(
  'keeps %s badges at the shared theme radius when callers specify another radius',
  (variant) => {
    render(
      <Badge variant={variant} className='rounded-full'>
        Current version
      </Badge>
    )

    expect(screen.getByText('Current version')).toHaveClass('rounded-md')
    expect(screen.getByText('Current version')).not.toHaveClass('rounded-full')
  }
)
