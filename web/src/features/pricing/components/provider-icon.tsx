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
import { LayoutGrid } from 'lucide-react'

import { getLobeIcon, getLobeIconNames } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

const iconNames = new Map(
  getLobeIconNames().map((name) => [name.toLowerCase(), name])
)
const vendorAliases = new Map([
  ['anthropic', 'Claude.Color'],
  ['xai', 'Grok'],
  ['glm', 'Zhipu.Color'],
  ['智譜', 'Zhipu.Color'],
  ['智谱', 'Zhipu.Color'],
])

export function ProviderIcon(props: { icon?: string; vendor?: string }) {
  const configured = props.icon?.trim().toLowerCase()
  let icon = iconNames.get(configured ?? '')
  if (props.vendor) {
    // Prefer a colored mark for vendors, but honor explicit category choices.
    const key = configured?.split('.')[0] || props.vendor.trim().toLowerCase()
    icon =
      iconNames.get(`${key}.color`) ??
      vendorAliases.get(key) ??
      iconNames.get(key)
  }
  return (
    <span
      aria-hidden='true'
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center',
        icon === 'OpenAI' && 'text-success',
        icon === 'Grok' && 'text-info',
        !icon && 'text-muted-foreground'
      )}
    >
      {icon ? getLobeIcon(icon, 16) : <LayoutGrid className='size-4' />}
    </span>
  )
}
