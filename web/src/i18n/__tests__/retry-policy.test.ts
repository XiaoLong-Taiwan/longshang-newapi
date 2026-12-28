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
import { describe, expect, test } from 'vitest'

import { resources } from '../testing-resources'

const descriptions = [
  'Measured from the primary start. Continue with other channels when this time expires.',
  'Used when retry until client disconnects is disabled. Set 0 to use RELAY_REQUEST_TIMEOUT.',
  'Includes the primary channel. Set 1 to retry channels sequentially.',
  'Wait before checking tried channels again. Channel cooldowns still apply.',
  'Start compatible backup channels while the primary is waiting. The first valid output wins and cancels pending attempts.',
  'Retry temporary upstream failures without an overall deadline for replayable generation requests.',
  'Give a freed parallel slot to the next eligible channel when an attempt fails.',
]

describe('first output failover descriptions', () => {
  test.each(Object.entries(resources))(
    '%s provides every description without falling back to English',
    (language, resource) => {
      const translations: Record<string, string> = resource.translation
      for (const key of descriptions) {
        expect(translations[key], key).toBeTypeOf('string')
        expect(translations[key], key).toBeTruthy()
        if (language !== 'en') {
          expect(translations[key], key).not.toBe(key)
        }
      }
    }
  )
})
