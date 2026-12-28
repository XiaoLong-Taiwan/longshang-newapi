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
import type { PricingData, PricingModel } from '@/features/pricing/types'

type ExampleModel = Pick<
  PricingModel,
  'model_name' | 'supported_endpoint_types'
>
type Endpoints = PricingData['supported_endpoint']

const exampleEndpoints = new Set([
  'openai',
  'openai-response',
  'anthropic',
  'gemini',
  'image-generation',
  'embeddings',
])

export function homeExamples(models: ExampleModel[], endpointMap: Endpoints) {
  const examples: ExampleModel[] = []
  for (const model of models) {
    // Only generate runnable samples for supported POST protocols and simple identifiers.
    if (!/^[\w./:-]+$/.test(model.model_name)) continue
    const supported = model.supported_endpoint_types?.filter((type) => {
      const info = endpointMap[type]
      return (
        exampleEndpoints.has(type) &&
        (!info?.method || info.method === 'POST') &&
        /^\/[\w./:{}-]+$/.test(info?.path || '')
      )
    })
    if (supported?.length) {
      examples.push({
        model_name: model.model_name,
        supported_endpoint_types: supported,
      })
    }
  }
  return examples
}
