import { describe, expect, it } from 'vitest'

import {
  parseCustomSidebarConfig,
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
  it.each(['   ', null, 42])(
    'keeps visible links and falls back to the default title for %j',
    (overviewTitle) => {
      const groups = [
        {
          label: 'Support',
          links: [
            {
              label: 'Help',
              url: 'https://example.com',
              displayLocation: 'both',
            },
          ],
        },
      ]
      const value = JSON.stringify({ overviewTitle, groups })
      expect(parseCustomSidebarConfig(value, 'overview')).toEqual({
        overviewTitle: '',
        groups,
      })
    }
  )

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

  it('round-trips independent overview icons and omits empty icons', () => {
    const serialized = serializeCustomSidebarGroups([
      {
        label: 'Community',
        links: [
          {
            label: 'Discord',
            url: 'https://discord.com',
            icon: 'discord',
            overviewIcon: 'https://example.com/discord.svg',
            displayLocation: 'both',
          },
          {
            label: 'Status',
            url: 'https://status.example.com',
            overviewIcon: '   ',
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

  it.each(['https://example.com/old', 'data:text/html,invalid'])(
    'uses only the shared URL when loading and saving a legacy overview URL of %s',
    (overviewUrl) => {
      const link = {
        label: 'Help',
        url: 'https://example.com/help',
        displayLocation: 'both' as const,
      }
      const groups = [{ label: 'Support', links: [{ ...link, overviewUrl }] }]
      const saved = JSON.stringify({ groups })
      const expected = [{ label: 'Support', links: [link] }]
      expect(parseCustomSidebarGroups(saved, 'sidebar')).toEqual(expected)
      expect(parseCustomSidebarGroups(saved, 'overview')).toEqual(expected)
      expect(JSON.parse(serializeCustomSidebarGroups(groups))).toEqual({
        groups: expected,
      })
    }
  )

  it('preserves links with both locations off for editing and hides them in both views', () => {
    const groups = [
      {
        label: 'Support',
        links: [
          {
            label: 'Help',
            url: 'https://example.com/help',
            icon: 'github',
            overviewIcon: 'discord',
            displayLocation: 'none' as const,
          },
        ],
      },
    ]
    const saved = serializeCustomSidebarGroups(groups)
    expect(parseCustomSidebarGroups(saved)).toEqual(groups)
    expect(parseCustomSidebarGroups(saved, 'sidebar')).toEqual([])
    expect(parseCustomSidebarGroups(saved, 'overview')).toEqual([])
  })

  it('keeps legacy links in the sidebar and skips empty groups at each placement', () => {
    const legacy = { label: 'Community', url: 'https://example.com' }
    const both = { ...legacy, label: 'Both', displayLocation: 'both' }
    const overview = { ...legacy, label: 'Guide', displayLocation: 'overview' }
    const value = JSON.stringify({
      groups: [
        { label: 'Empty', links: [] },
        { label: 'Shared', links: [legacy, both] },
        { label: 'Guide', links: [overview] },
      ],
    })
    expect(parseCustomSidebarGroups(value, 'sidebar')).toEqual([
      { label: 'Shared', links: [legacy, both] },
    ])
    expect(parseCustomSidebarGroups(value, 'overview')).toEqual([
      { label: 'Shared', links: [both] },
      { label: 'Guide', links: [overview] },
    ])
    expect(
      parseCustomSidebarGroups(JSON.stringify([legacy]), 'overview')
    ).toEqual([])
    expect(parseCustomSidebarGroups(value)[0]).toEqual({
      label: 'Empty',
      links: [],
    })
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
            {
              label: 'Invalid shared URL',
              url: 'javascript:alert(1)',
              overviewUrl: 'https://example.com',
              displayLocation: 'both',
            },
            {
              label: 'Unsafe image',
              url: 'https://example.com',
              icon: 'data:image/svg+xml,invalid',
            },
            {
              label: 'Unsafe overview image',
              url: 'https://example.com',
              overviewIcon: 'javascript:alert(1)',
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
