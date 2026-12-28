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

import { THEME_PRESETS } from '@/lib/theme-customization'

const theme = postcss.parse(
  readFileSync(resolve('src/styles/theme.css'), 'utf8')
)
const presets = postcss.parse(
  readFileSync(resolve('src/styles/theme-presets.css'), 'utf8')
)
const neutralHex = /^#([\da-f]{2})\1\1$/i
const palettes = THEME_PRESETS.flatMap((preset) =>
  [':root', '.dark'].map((selector) => [selector, preset.value] as const)
)

function palette(selector: string, preset = 'default'): Map<string, string> {
  const values = new Map<string, string>()
  theme.walkRules(selector, (rule) => {
    rule.walkDecls((declaration) => {
      values.set(declaration.prop, declaration.value)
    })
  })
  const presetSelector = `${selector === '.dark' ? '.dark ' : ''}[data-theme-preset='${preset}']`
  presets.walkRules(presetSelector, (rule) => {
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

function contrast(fg: string, bg: string) {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function tintedSurface(fg: string, bg: string, alpha: number) {
  const channels = [1, 3, 5].map((offset) => {
    const ink = Number.parseInt(fg.slice(offset, offset + 2), 16)
    const surface = Number.parseInt(bg.slice(offset, offset + 2), 16)
    return Math.round(ink * alpha + surface * (1 - alpha))
      .toString(16)
      .padStart(2, '0')
  })
  return `#${channels.join('')}`
}

describe('shared theme appearance', () => {
  it.each(palettes)(
    'keeps status text, tinted badges, fields and charts distinguishable in the %s %s palette',
    (selector, preset) => {
      const colors = palette(selector, preset)
      for (const surface of [
        '--background',
        '--card',
        '--muted',
        '--secondary',
        '--popover',
        '--sidebar',
        '--accent',
      ]) {
        const bg = colors.get(surface) ?? ''
        for (const ink of [
          '--primary',
          '--destructive',
          '--success',
          '--warning',
          '--info',
          '--neutral',
        ]) {
          const fg = colors.get(ink) ?? ''
          expect(
            contrast(fg, bg),
            `${ink} on ${surface}`
          ).toBeGreaterThanOrEqual(4.5)
          expect(
            contrast(fg, tintedSurface(fg, bg, 0.1)),
            `${ink} badge on ${surface}`
          ).toBeGreaterThanOrEqual(4.5)
        }
        expect(
          contrast(colors.get('--muted-foreground') ?? '', bg),
          `muted text on ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
        for (const graphic of [
          '--input',
          '--ring',
          '--chart-1',
          '--chart-2',
          '--chart-3',
          '--chart-4',
          '--chart-5',
        ]) {
          expect(
            contrast(colors.get(graphic) ?? '', bg),
            `${graphic} on ${surface}`
          ).toBeGreaterThanOrEqual(3)
        }
        if (['--background', '--card', '--popover'].includes(surface)) {
          const danger = colors.get('--destructive') ?? ''
          expect(
            contrast(danger, tintedSurface(danger, bg, 0.2)),
            `destructive action on ${surface}`
          ).toBeGreaterThanOrEqual(4.5)
          expect(
            contrast(
              colors.get('--primary-foreground') ?? '',
              tintedSurface(colors.get('--primary') ?? '', bg, 0.8)
            ),
            `primary action on ${surface}`
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  )
  it('uses the system font stack with explicit Chinese fallbacks by default', () => {
    expect(palette(':root').get('--font-ui-sans')).toBe('var(--font-system)')
    const fonts = new Map<string, string>()
    theme.walkAtRules('theme', (rule) => {
      rule.walkDecls(/^--font-/, (declaration) => {
        fonts.set(declaration.prop, declaration.value)
      })
    })

    expect(fonts.get('--font-system')).toContain('system-ui')
    expect(fonts.get('--font-system')).toContain('PingFang TC')
    expect(fonts.get('--font-system')).toContain('Microsoft YaHei')
    expect(fonts.get('--font-system')).toContain('Noto Sans CJK SC')
    expect(fonts.get('--font-public-sans')).toContain('var(--font-system)')
  })

  it.each(palettes)(
    'keeps surfaces neutral and action and status colors distinct in the %s %s palette',
    (selector, preset) => {
      const values = palette(selector, preset)
      for (const token of [
        '--background',
        '--card',
        '--popover',
        '--sidebar',
        '--muted',
        '--accent',
        '--secondary',
        '--border',
      ]) {
        expect(values.get(token), token).toMatch(neutralHex)
      }

      const colors = [
        '--primary',
        '--success',
        '--warning',
        '--destructive',
        '--info',
      ].map((token) => values.get(token))
      for (const color of colors) {
        expect(color).toMatch(/^#[\da-f]{6}$/i)
        expect(color).not.toMatch(neutralHex)
      }
      expect(new Set(colors).size).toBe(colors.length)
    }
  )

  it('preserves the color utilities used by feature labels and badges', () => {
    theme.walkDecls(
      /^--color-(?:red|green|emerald|amber|blue)-\d+$/,
      (decl) => {
        expect(decl.value, decl.prop).not.toMatch(/var\(--color-neutral-/)
      }
    )
  })

  it('offers only neutral color previews in the theme picker', () => {
    expect(THEME_PRESETS.map((preset) => preset.value)).toEqual([
      'default',
      'graphite',
      'simple-large',
    ])
    for (const preset of THEME_PRESETS) {
      for (const color of preset.swatches) {
        expect(color).toMatch(neutralHex)
      }
    }
  })

  it('uses 8px corners for every default radius utility', () => {
    const values = palette(':root')
    expect(values.get('--radius')).toBe('8px')
    const radii = new Map<string, string>()
    theme.walkAtRules('theme', (rule) => {
      rule.walkDecls(/^--radius-/, (declaration) => {
        radii.set(declaration.prop, declaration.value)
      })
    })
    for (const size of ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']) {
      expect(radii.get(`--radius-${size}`)).toBe(`var(--ui-radius-${size})`)
      expect(values.get(`--ui-radius-${size}`)).toBe('var(--radius)')
    }
    // Legacy saved preferences must inherit the root value, including when a
    // new preset is added. No preset should carry a second set of dimensions.
    const overrides: string[] = []
    presets.walkDecls(/^--(?:ui-)?radius(?:-|$)/, (declaration) => {
      overrides.push(declaration.prop)
    })
    expect(overrides).toEqual([])
  })

  it.each(palettes)(
    'maintains readable text in the %s %s palette',
    (selector, preset) => {
      const values = palette(selector, preset)
      for (const [foreground, background] of [
        ['--foreground', '--background'],
        ['--card-foreground', '--card'],
        ['--muted-foreground', '--card'],
        ['--muted-foreground', '--muted'],
        ['--primary-foreground', '--primary'],
        ['--primary', '--card'],
        ['--primary', '--background'],
        ['--success', '--card'],
        ['--warning', '--card'],
        ['--destructive', '--card'],
        ['--info', '--card'],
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
