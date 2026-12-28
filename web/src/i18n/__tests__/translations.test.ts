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

import { resources } from '../testing-resources'

test.each(Object.entries(resources))(
  '%s keeps all interpolation variables intact',
  (_, dict) => {
    const variables = (s: string) => s.match(/{{[^}]+}}/g)?.sort() ?? []
    const en: Record<string, string> = resources.en.translation
    const invalid = Object.entries(dict.translation).filter(
      ([key, value]) =>
        !en[key] ||
        /__ PH_\d+ __/.test(value) ||
        variables(en[key]).join() !== variables(value).join()
    )
    expect(invalid).toEqual([])
  }
)

test.each(Object.entries(resources))(
  '%s distinguishes site settings from operations',
  (_, dict) => {
    expect(dict.translation['System Information']).not.toBe(
      dict.translation['System Info']
    )
  }
)
