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

import { getDocsLink, parseHeaderNavModules } from '../nav-modules'

test.each([
  ['', null],
  ['  ', null],
  ['/docs', '/docs'],
  [' //bad.example', null],
  ['/\\bad.example', null],
  ['javascript:alert(1)', null],
  [' https://example.com/docs ', 'https://example.com/docs'],
])('documentation target %s is validated', (docs_link, expected) => {
  expect(getDocsLink({ docs_link })).toBe(expected)
  expect(
    getDocsLink({ docs_link, HeaderNavModules: '{"docs":false}' })
  ).toBeNull()
})

test('existing settings keep the public group entry until disabled', () => {
  expect(parseHeaderNavModules('{}').groupHealth).toBe(true)
  expect(parseHeaderNavModules('{"groupHealth":false}').groupHealth).toBe(false)
})
