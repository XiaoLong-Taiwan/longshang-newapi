import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table'

import { getResolvedColumnClassName } from '../column-pinning'

it.each(['left', 'right'] as const)(
  'keeps the %s fixed cell opaque and synchronized with its row background',
  (side) => {
    const columnClassName = getResolvedColumnClassName(undefined, [
      { columnId: 'actions', side },
    ])
    const { rerender } = render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell className={columnClassName('actions', 'cell')}>
              Actions
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    )
    const cell = screen.getByRole('cell')
    expect(cell).toHaveClass('sticky', `${side}-0`, 'z-10', 'bg-inherit')
    expect(cell.closest('tr')).toHaveClass(
      'bg-(--table-row)',
      'data-[state=selected]:bg-muted',
      'hover:[background-color:color-mix(in_oklch,var(--muted)_50%,var(--table-row))]',
      'has-aria-expanded:[background-color:color-mix(in_oklch,var(--muted)_50%,var(--table-row))]'
    )

    rerender(
      <Table>
        <TableBody>
          <TableRow data-state='selected'>
            <TableCell className={columnClassName('actions', 'cell')}>
              <Button aria-expanded='true'>Actions</Button>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    )
    expect(screen.getByRole('cell')).toHaveClass('bg-inherit')
    expect(screen.getByRole('cell').closest('tr')).toHaveAttribute(
      'data-state',
      'selected'
    )
  }
)
