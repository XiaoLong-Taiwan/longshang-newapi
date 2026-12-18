import { describe, expect, it } from 'vitest'

import {
  parseCustomSidebarLinks,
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
