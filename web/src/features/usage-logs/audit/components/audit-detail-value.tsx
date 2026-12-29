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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { IpAddress } from '@/components/ip-address'
import { cn } from '@/lib/utils'

export function AuditDetailValue(props: {
  label: string
  value: string
  mono?: boolean
  copyable?: boolean
  ip?: boolean
}) {
  const { t } = useTranslation()
  let content: ReactNode = props.value
  if (props.ip) {
    // Keep the original separators and copy payload for multi-address fields.
    content = Array.from(props.value.matchAll(/([^,\s]+)|[,\s]+/g), (match) => {
      if (!match[1]) return match[0]
      return <IpAddress key={match.index} ip={match[1]} />
    })
  }
  return (
    <div className='flex min-w-0 items-start gap-1 text-xs'>
      <span
        className={cn(
          'min-w-0 flex-1 leading-5 wrap-anywhere break-normal whitespace-pre-wrap',
          props.mono && 'font-mono'
        )}
      >
        {content}
      </span>
      {(props.copyable || props.value.length > 48) && (
        <CopyButton
          value={props.value}
          className='size-5'
          iconClassName='size-3'
          aria-label={t('Copy {{field}}', { field: props.label })}
        />
      )}
    </div>
  )
}
