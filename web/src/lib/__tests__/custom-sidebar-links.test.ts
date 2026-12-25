import { describe, expect, it } from 'vitest'

import {
  parseCustomSidebarLinks,
  parseCustomSidebarGroups,
  serializeCustomSidebarGroups,
  serializeCustomSidebarLinks,
} from '../custom-sidebar-links'

describe('custom sidebar links', () => {
  it('keeps multiple valid external links and ignores malformed entries', () => {
    const links = parseCustomSidebarLinks(
      JSON.stringify([
        { label: 'Community', url: 'https://community.example.com' },
        { label: 'Status', url: 'https://status.example.com' },
        { label: '', url: 'https://invalid.example.com' },
        { label: 'Unsafe', url: 'javascript:alert(1)' },
      ])
    )

    expect(links).toEqual([
      { label: 'Community', url: 'https://community.example.com' },
      { label: 'Status', url: 'https://status.example.com' },
    ])
  })

  it('serializes trimmed links for the settings option', () => {
    expect(
      serializeCustomSidebarLinks([
        { label: ' Community ', url: ' https://community.example.com ' },
      ])
    ).toBe('[{"label":"Community","url":"https://community.example.com"}]')
  })
})

describe('custom sidebar categories', () => {
  it('reads legacy links as a default category', () => {
    expect(
      parseCustomSidebarGroups(
        '[{"label":"QQ 官方群組","url":"https://qm.qq.com/q/community"}]'
      )
    ).toEqual([
      {
        label: '',
        links: [{ label: 'QQ 官方群組', url: 'https://qm.qq.com/q/community' }],
      },
    ])
  })

  it('round-trips category names, custom button names, icons and colors', () => {
    const groups = [
      {
        label: ' 官方社群 ',
        icon: 'discord',
        iconColor: 'white' as const,
        links: [
          {
            label: ' 聯絡我們 ',
            url: ' https://t.me/community ',
            icon: 'telegram',
            iconColor: 'auto' as const,
          },
        ],
      },
    ]
    expect(
      parseCustomSidebarGroups(serializeCustomSidebarGroups(groups))
    ).toEqual([
      {
        label: '官方社群',
        icon: 'discord',
        iconColor: 'white',
        links: [
          {
            label: '聯絡我們',
            url: 'https://t.me/community',
            icon: 'telegram',
            iconColor: 'auto',
          },
        ],
      },
    ])
  })

  it('round-trips independent overview icons and display locations', () => {
    const serialized = serializeCustomSidebarGroups([
      {
        label: 'Community',
        links: [
          {
            label: 'Discord',
            url: 'https://discord.com',
            icon: 'discord',
            overviewIcon: 'https://example.com/discord.svg',
            overviewUrl: 'https://example.com/discord-overview',
            displayLocation: 'both',
          },
          {
            label: 'Status',
            url: 'https://status.example.com',
            displayLocation: 'overview',
          },
        ],
      },
    ])

    expect(parseCustomSidebarGroups(serialized)).toEqual([
      {
        label: 'Community',
        links: [
          {
            label: 'Discord',
            url: 'https://discord.com',
            icon: 'discord',
            overviewIcon: 'https://example.com/discord.svg',
            overviewUrl: 'https://example.com/discord-overview',
            displayLocation: 'both',
          },
          {
            label: 'Status',
            url: 'https://status.example.com',
            displayLocation: 'overview',
          },
        ],
      },
    ])
  })

  it('preserves valid categories and custom image URLs while excluding invalid input', () => {
    const value = JSON.stringify({
      groups: [
        null,
        { label: 4, links: [] },
        {
          label: 'Support',
          links: [
            {
              label: 'Help',
              url: 'https://example.com',
              icon: 'https://example.com/help.svg',
            },
            { label: 'Invalid', url: 'javascript:alert(1)' },
            {
              label: 'Unsafe image',
              url: 'https://example.com',
              icon: 'data:image/svg+xml,invalid',
            },
          ],
        },
      ],
    })
    expect(parseCustomSidebarGroups(value)).toEqual([
      {
        label: 'Support',
        links: [
          {
            label: 'Help',
            url: 'https://example.com',
            icon: 'https://example.com/help.svg',
          },
        ],
      },
    ])
    expect(parseCustomSidebarGroups('invalid')).toEqual([])
    expect(parseCustomSidebarGroups('')).toEqual([])
  })
})
