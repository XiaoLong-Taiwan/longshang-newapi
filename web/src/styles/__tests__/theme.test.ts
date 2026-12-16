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
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import postcss from 'postcss'
import { describe, expect, it } from 'vitest'

const theme = postcss.parse(
  readFileSync(resolve('src/styles/theme.css'), 'utf8')
)
const presets = postcss.parse(
  readFileSync(resolve('src/styles/theme-presets.css'), 'utf8')
)

function palette(selector: string): Map<string, string> {
  const values = new Map<string, string>()
  theme.walkRules(selector, (rule) => {
    rule.walkDecls((declaration) => {
      values.set(declaration.prop, declaration.value)
    })
  })
  return values
}

function luminance(hex: string): number {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)
    ?.map((channel) => {
      const value = Number.parseInt(channel, 16) / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
  if (!channels) throw new Error('Expected a hexadecimal theme color')
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

describe('shared theme appearance', () => {
  it('keeps surfaces and controls at 18px across presets and legacy radius preferences', () => {
    expect(palette(':root').get('--radius')).toBe('18px')
    const radii = new Map<string, string>()
    theme.walkAtRules('theme', (rule) => {
      rule.walkDecls(/^--radius-/, (declaration) => {
        radii.set(declaration.prop, declaration.value)
      })
    })
    for (const size of ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']) {
      expect(radii.get(`--radius-${size}`)).toBe('var(--radius)')
    }
    presets.walkDecls(/^--radius/, (declaration) => {
      expect(declaration.value).toBe('18px')
    })
  })

  it.each([':root', '.dark'])(
    'maintains readable text in the %s palette',
    (selector) => {
      const values = palette(selector)
      for (const [foreground, background] of [
        ['--foreground', '--background'],
        ['--card-foreground', '--card'],
        ['--muted-foreground', '--card'],
        ['--muted-foreground', '--muted'],
        ['--primary-foreground', '--primary'],
        ['--accent-foreground', '--accent'],
        ['--sidebar-foreground', '--sidebar'],
        ['--sidebar-accent-foreground', '--sidebar-accent'],
      ]) {
        const light = luminance(values.get(foreground) ?? '')
        const dark = luminance(values.get(background) ?? '')
        expect(
          (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05),
          `${foreground} on ${background}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  )
})
