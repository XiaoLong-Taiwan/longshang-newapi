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
import z from 'zod'

import type { PricingModel } from '../types'
import { getCatalogText } from './filters'

declare module '@tanstack/react-router' {
  interface HistoryState {
    fromModelCatalogLink?: boolean
    catalogInputKey?: string
  }
}
const optionalFilter = z.string().trim().max(256).optional().catch(undefined)
export const catalogSearchSchema = z.object({
  search: optionalFilter,
  sort: optionalFilter,
  vendor: optionalFilter,
  group: optionalFilter,
  quotaType: optionalFilter,
  endpointType: optionalFilter,
  tag: optionalFilter,
  task: z
    .enum(['chat', 'code', 'image', 'embeddings'])
    .optional()
    .catch(undefined),
  tokenUnit: z.enum(['M', 'K']).optional().catch(undefined),
  view: z.enum(['card', 'table']).optional().catch(undefined),
  rechargePrice: z.boolean().optional().catch(undefined),
  tab: z.enum(['overview', 'performance', 'api']).optional().catch(undefined),
})
export type CatalogSearch = z.infer<typeof catalogSearchSchema>
export const catalogListSearchSchema = catalogSearchSchema.extend({
  details: optionalFilter,
})

// URL and history can be shared. Keep arbitrary text, credentials and private notes local.
export function publicCatalogSearch(value: string, models: PricingModel[]) {
  const text = value.trim()
  if (
    !text ||
    text.length > 128 ||
    !/^[-\p{L}\p{N}._ :/+]+$/u.test(text) ||
    /^(sk-|bearer |eyJ|pk-|gh[pousr]_|AIza)/i.test(text)
  ) {
    return undefined
  }
  const needle = text.toLowerCase()
  const matches = models.some((model) => {
    const fields = getCatalogText(model)
    // Descriptions and whole tag strings are searchable locally only.
    return (
      fields.common.some((field) => field.includes(needle)) ||
      fields.tags.some((tag) => tag.includes(needle))
    )
  })
  return matches ? text : undefined
}
