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
import { expect, test } from 'vitest'

import {
  CHANNEL_FORM_DEFAULT_VALUES,
  channelFormSchema,
  transformFormDataToCreatePayload,
} from '../channel-form'

const channel = {
  ...CHANNEL_FORM_DEFAULT_VALUES,
  name: 'Internal routing name',
  models: 'alpha, beta',
  test_model: 'alpha',
}

test('new channels do not publish their name or test model by default', () => {
  const payload = transformFormDataToCreatePayload(channel).channel
  const settings = JSON.parse(payload.settings ?? '{}')
  expect(settings).not.toHaveProperty('health_name')
  expect(settings).not.toHaveProperty('health_model')
})

test('public monitoring accepts an 80-character alias and preserves the exact model ID', () => {
  const alias = '🌏'.repeat(80)
  const form = channelFormSchema.parse({
    ...channel,
    health_enabled: true,
    health_name: `  ${alias}  `,
    health_model: 'beta',
  })
  const payload = transformFormDataToCreatePayload(form).channel
  expect(JSON.parse(payload.settings ?? '{}')).toMatchObject({
    health_name: alias,
    health_model: 'beta',
  })
})

test.each([
  ['blank alias', '  ', 'alpha', 'health_name'],
  ['oversized alias', 'x'.repeat(81), 'alpha', 'health_name'],
  ['removed model', 'Public', 'previous-model', 'health_model'],
  ['wrong case', 'Public', 'ALPHA', 'health_model'],
  ['multiple models', 'Public', 'alpha,beta', 'health_model'],
])('public monitoring rejects a %s', (_, name, model, field) => {
  const result = channelFormSchema.safeParse({
    ...channel,
    health_enabled: true,
    health_name: name,
    health_model: model,
  })
  expect(result.error?.issues).toMatchObject([{ path: [field] }])
})
