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
import type { ReactNode } from 'react'

export function StatItem(props: { value: ReactNode; description: string }) {
  return (
    <div className='flex min-w-0 flex-col-reverse items-center justify-center gap-1.5 px-2 text-center [overflow-wrap:anywhere] @2xl/stats:flex-row-reverse @2xl/stats:gap-3'>
      <dt className='text-muted-foreground text-xs font-medium @2xl/stats:text-sm'>
        {props.description}
      </dt>
      <dd className='text-primary inline-flex min-w-0 items-center gap-2 text-lg leading-tight font-semibold tracking-tight tabular-nums @2xl/stats:text-2xl'>
        {props.value}
      </dd>
    </div>
  )
}
