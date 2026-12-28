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
import type { PricingModel } from '../types'
import type { CatalogSearch } from './catalog-search'
import { parseTags } from './filters'

export const taskLabels = {
  chat: 'Chat',
  code: 'Coding',
  image: 'Image generation',
  embeddings: 'Embeddings',
} as const

const taskCapabilities = {
  chat: [
    'openai',
    'openai-response',
    'anthropic',
    'gemini',
    'chat',
    '对话',
    '對話',
  ],
  code: ['code', 'coding', 'programming', '编程', '程式'],
  image: [
    'image-generation',
    'image-edit',
    'text-to-image',
    '文生图',
    '文生圖',
  ],
  embeddings: ['embeddings', 'embedding', '向量'],
}

export function filterByTask(
  models: PricingModel[],
  task?: CatalogSearch['task']
) {
  if (!task) return models
  return models.filter((model) =>
    [...(model.supported_endpoint_types ?? []), ...parseTags(model.tags)].some(
      (value) => taskCapabilities[task].includes(value.toLowerCase())
    )
  )
}
