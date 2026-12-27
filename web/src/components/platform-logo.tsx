/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
*/

import { useState } from 'react'

import { cn } from '@/lib/utils'

export function PlatformLogo(props: {
  src?: string
  loading?: 'eager' | 'lazy'
  className?: string
  imageClassName?: string
}) {
  const [failedSource, setFailedSource] = useState<string>()
  const size = cn('size-8 shrink-0 rounded-md', props.className)
  if (!props.src || props.src === failedSource) {
    return <span className={cn('bg-muted', size)} aria-hidden='true' />
  }
  return (
    <img
      src={props.src}
      alt=''
      aria-hidden='true'
      loading={props.loading ?? 'lazy'}
      referrerPolicy='no-referrer'
      className={cn(size, 'object-contain', props.imageClassName)}
      onError={() => setFailedSource(props.src)}
    />
  )
}
