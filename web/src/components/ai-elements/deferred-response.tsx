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
import { lazy, Suspense, type ComponentType } from 'react'

import { cn } from '@/lib/utils'

import type { ResponseProps } from './response-types'

function PlainResponse(props: ResponseProps) {
  return (
    <div
      className={cn(
        'min-w-0 whitespace-pre-wrap wrap-anywhere',
        props.className
      )}
    >
      {props.children}
    </div>
  )
}

const MarkdownResponse = lazy<ComponentType<ResponseProps>>(() =>
  import('./response')
    .then(({ Response }) => ({ default: Response }))
    .catch(() => ({ default: PlainResponse }))
)

// Keep streaming text visible while the parser loads, even on a cold connection.
export function DeferredResponse(props: ResponseProps) {
  return (
    <Suspense fallback={<PlainResponse {...props} />}>
      <MarkdownResponse {...props} />
    </Suspense>
  )
}
