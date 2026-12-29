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
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { PricingSidebar } from '../components/pricing-sidebar'
import {
  PricingToolbar,
  type PricingToolbarProps,
} from '../components/pricing-toolbar'
import { SearchBar } from '../components/search-bar'
import { filterByQuotaType } from '../lib/filters'
import type { PricingModel } from '../types'

function toolbarProps(): PricingToolbarProps {
  return {
    filteredCount: 2,
    totalCount: 2,
    sortBy: 'name',
    tokenUnit: 'M',
    showRechargePrice: false,
    viewMode: 'card',
    quotaTypeFilter: 'all',
    endpointTypeFilter: 'all',
    vendorFilter: 'all',
    groupFilter: 'all',
    tagFilter: 'all',
    onSortChange: vi.fn(),
    onTokenUnitChange: vi.fn(),
    onRechargePriceChange: vi.fn(),
    onViewModeChange: vi.fn(),
    onQuotaTypeChange: vi.fn(),
    onEndpointTypeChange: vi.fn(),
    onVendorChange: vi.fn(),
    onGroupChange: vi.fn(),
    onTagChange: vi.fn(),
    vendors: [],
    groups: ['default', 'premium'],
    groupRatios: { default: 1, premium: 3 },
    tags: [],
    models: [],
    hasActiveFilters: false,
    activeFilterCount: 0,
    onClearFilters: vi.fn(),
  }
}

describe('pricing controls', () => {
  it('keeps group ratios below the name and uses the shared radius for filter buttons', () => {
    render(<PricingSidebar {...toolbarProps()} />)

    const sidebar = within(screen.getByRole('complementary'))
    const options = sidebar
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'))
    expect(options.length).toBeGreaterThan(0)
    for (const option of options) {
      expect(option).toHaveClass('rounded-md')
    }
    expect(
      sidebar.getByRole('heading', { name: 'Provider filters' })
    ).toBeVisible()
    const group = sidebar.getByRole('button', { name: /premium ×3/ })
    expect(group).toHaveClass('flex-col', 'min-h-11')
    expect(within(group).getByText('×3')).toHaveClass('tabular-nums')
  })

  it('wraps whole group buttons while keeping mixed-language names and multipliers on separate single lines', () => {
    const groups = ['CLAUDE-企業渠道', 'CLAUDE-普通渠道', 'CLAUDE-特惠渠道']
    render(
      <PricingSidebar
        {...toolbarProps()}
        groups={groups}
        groupRatios={{
          'CLAUDE-企業渠道': 1.5,
          'CLAUDE-普通渠道': 1,
          'CLAUDE-特惠渠道': 0.2,
        }}
      />
    )
    const category = screen.getByRole('group', { name: 'Claude' })
    expect(category).toHaveClass('flex-wrap')
    const button = within(category).getByRole('button', {
      name: 'CLAUDE-企業渠道 ×1.5',
    })
    expect(button).toHaveClass('min-w-auto', 'max-w-full', 'whitespace-nowrap')
    expect(within(button).getByText('CLAUDE-企業渠道')).toHaveClass('truncate')
    expect(within(button).getByText('×1.5')).toHaveClass('truncate')
  })

  it('uses the configured order and only lists each available group once, including uncategorized groups', async () => {
    const user = userEvent.setup()
    const long = 'special-group-'.repeat(8)
    const props = {
      ...toolbarProps(),
      groups: ['default', 'premium', long, 'Gemini-Unassigned'],
      groupRatios: { default: 0, premium: 0.00024 },
      groupCategories: [
        {
          name: 'Studio',
          icon: 'Gemini.Color',
          groups: ['premium', long, 'hidden'],
        },
        { name: 'Private', icon: '', groups: ['hidden'] },
        { name: 'Basic', icon: '', groups: ['default', 'premium'] },
      ],
      groupFilter: 'premium',
    }
    render(<PricingSidebar {...props} />)
    const headings = screen.getAllByRole('heading', { level: 3 })
    expect(headings).toHaveLength(3)
    expect(headings[0]).toHaveAccessibleName('Studio')
    expect(headings[1]).toHaveAccessibleName('Basic')
    expect(headings[2]).toHaveAccessibleName('Other')
    expect(screen.queryByText('hidden')).toBeNull()
    const studio = within(screen.getByRole('group', { name: 'Studio' }))
    expect(studio.getByTitle(long)).toHaveTextContent(long)
    expect(studio.getByText(long)).toHaveClass('max-w-full', 'truncate')
    expect(studio.getByTitle(long)).toHaveAccessibleName(long)
    expect(
      screen.getByRole('button', { name: 'premium ×0.00024' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('group', { name: 'Other' })).toHaveTextContent(
      'Gemini-Unassigned'
    )
    await user.click(screen.getByRole('button', { name: 'default ×0' }))
    expect(props.onGroupChange).toHaveBeenCalledWith('default')
    const toggle = screen.getByRole('button', { name: 'Groups' })
    toggle.focus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'All Groups' }))
    expect(props.onGroupChange).toHaveBeenLastCalledWith('all')
  })

  it('only infers families when the server has no configured categories', () => {
    const props = {
      ...toolbarProps(),
      groups: [
        'GPT-Pro',
        'CC福利',
        'google',
        'Codex福利',
        'DeepSeek',
        '智譜',
        'xAI',
        'normal',
      ],
    }
    const { rerender } = render(
      <PricingSidebar {...props} groupCategories={null} />
    )
    for (const name of [
      'GPT / Codex',
      'Claude',
      'Gemini',
      'DeepSeek',
      'GLM',
      'Grok',
      'Other',
    ]) {
      expect(screen.getByRole('group', { name })).toBeVisible()
    }
    expect(
      screen.getByRole('group', { name: 'GPT / Codex' })
    ).toHaveTextContent('Codex福利')
    rerender(<PricingSidebar {...props} groupCategories={[]} />)
    expect(screen.queryByRole('group', { name: 'GPT / Codex' })).toBeNull()
    expect(screen.getByRole('group', { name: 'Other' })).toHaveTextContent(
      'GPT-Pro'
    )
  })

  it('updates small multipliers on language changes and falls back safely for unsupported languages', async () => {
    render(
      <PricingSidebar {...toolbarProps()} groupRatios={{ premium: 0.002 }} />
    )
    try {
      for (const language of [
        'zhCN',
        'zhTW',
        'en',
        'fr',
        'ru',
        'ja',
        'vi',
        'not_valid',
      ]) {
        await act(() => i18next.changeLanguage(language))
        const ratio = ['fr', 'ru', 'vi'].includes(language) ? '0,002' : '0.002'
        expect(screen.getByTitle('premium')).toHaveTextContent(`×${ratio}`)
      }
    } finally {
      await act(() => i18next.changeLanguage('en'))
    }
  })

  it('expands long tag lists and keeps the selected tag visible when collapsed', async () => {
    const user = userEvent.setup()
    const props = {
      ...toolbarProps(),
      tags: Array.from({ length: 11 }, (_, i) => `tag-${i}`),
    }
    const { rerender } = render(<PricingSidebar {...props} />)
    expect(screen.queryByText('tag-10')).toBeNull()
    expect(
      screen.getByText('tag-7').closest('button')?.parentElement
    ).toHaveClass('grid-cols-2')
    await user.click(screen.getByRole('button', { name: /Show all tags/ }))
    await user.click(screen.getByText('tag-10'))
    expect(props.onTagChange).toHaveBeenCalledWith('tag-10')
    rerender(<PricingSidebar {...props} tagFilter='tag-10' />)
    await user.click(screen.getByRole('button', { name: 'Show less' }))
    expect(screen.queryByText('tag-9')).toBeNull()
    expect(screen.getByRole('button', { name: /^tag-10/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('focuses model search with Ctrl K and clears a long query with its named action', async () => {
    const user = userEvent.setup()
    const clear = vi.fn()
    render(
      <SearchBar
        value='a very long model name with a provider and endpoint'
        onChange={vi.fn()}
        onClear={clear}
      />
    )
    const search = screen.getByRole('searchbox', { name: 'Search models' })
    await user.keyboard('{Control>}k{/Control}')
    expect(search).toHaveFocus()
    expect(search).toHaveClass('min-w-0', 'h-12')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(clear).toHaveBeenCalledOnce()
  })

  it.each<{
    name: string
    pricing: Partial<PricingModel>
    matches: string[]
  }>([
    { name: 'legacy token pricing', pricing: {}, matches: ['token'] },
    {
      name: 'legacy per-request pricing',
      pricing: { quota_type: 1, model_price: 0.01 },
      matches: ['request'],
    },
    {
      name: 'dynamic fixed pricing with a legacy token quota type',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("request", fixed(0.01))',
      },
      matches: ['request'],
    },
    {
      name: 'free dynamic per-request pricing',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'v1:tier("free", fixed(0))',
      },
      matches: ['request'],
    },
    {
      name: 'request-dependent fixed tiers with an extra multiplier',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          '(param("quality") == "hd" ? tier("hd", fixed(0.02)) : tier("base", fixed(0.01))) * (header("x-fast") == "true" ? 2 : 1)',
      },
      matches: ['request'],
    },
    {
      name: 'mixed pricing across nested time tiers classified only as token-based',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'hour("UTC") < 12 ? (len < 1000 ? tier("short", fixed(0.01)) : tier("long", p * 2 + c * 8)) : tier("night", fixed(0.02))',
      },
      matches: ['token'],
    },
    {
      name: 'mixed pricing overriding a legacy request quota type',
      pricing: {
        quota_type: 1,
        billing_mode: 'tiered_expr',
        billing_expr:
          'len < 1000 ? tier("short", fixed(0.01)) : tier("long", p * 2 + c * 8)',
      },
      matches: ['token'],
    },
    {
      name: 'dynamic token pricing overriding a legacy request quota type',
      pricing: {
        quota_type: 1,
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", p * 2 + c * 8)',
      },
      matches: ['token'],
    },
    {
      name: 'token pricing with fixed syntax only in its tier label',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("fixed(0.01)", p * 2)',
      },
      matches: ['token'],
    },
    {
      name: 'task usage retaining its separate category',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", u("seconds") * 0.4)',
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
      matches: ['task'],
    },
    {
      name: 'a plugin model whose ordinary requests pay a token ratio',
      pricing: {
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        ordinary_pricing: true,
        billing_plugin_variants: [
          {
            plugin_key: 'alpha',
            plugin_name: 'Alpha',
            billing_mode: 'tiered_expr',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
            },
          },
        ],
      },
      matches: ['token'],
    },
    {
      name: 'a plugin model without ordinary requests retaining the task category',
      pricing: {
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        billing_plugin_variants: [
          {
            plugin_key: 'alpha',
            plugin_name: 'Alpha',
            billing_mode: 'tiered_expr',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
            },
          },
        ],
      },
      matches: ['task'],
    },
    {
      name: 'unparseable dynamic pricing retaining its legacy category',
      pricing: {
        quota_type: 1,
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("request", fixed(',
      },
      matches: ['request'],
    },
  ])(
    'keeps filter results and sidebar counts consistent for $name',
    ({ pricing, matches }) => {
      const model: PricingModel = {
        id: 1,
        model_name: 'pricing-model',
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 1,
        enable_groups: ['default'],
        ...pricing,
      }
      const models = [model]
      render(<PricingSidebar {...toolbarProps()} models={models} />)

      for (const [quotaType, label] of [
        ['token', 'Token-based'],
        ['request', 'Per Request'],
        ['task', 'Task billing'],
      ]) {
        const included = matches.includes(quotaType)
        expect(filterByQuotaType(models, quotaType)).toEqual(
          included ? [model] : []
        )
        expect(
          screen.getByRole('button', {
            name: new RegExp(`^${label}\\s*${included ? 1 : 0}$`),
          })
        ).toBeVisible()
      }
      expect(filterByQuotaType(models, 'all')).toEqual([model])
      expect(
        screen.getByRole('button', { name: /^All Models\s*1$/ })
      ).toBeVisible()
    }
  )

  it('counts each model once per filter and updates counts when the catalog changes', () => {
    const props = toolbarProps()
    const base: PricingModel = {
      id: 1,
      model_name: 'text-model',
      vendor_name: 'Vendor A',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 1,
      enable_groups: ['default'],
      tags: 'Chat,chat',
      supported_endpoint_types: ['openai', 'openai'],
    }
    const models: PricingModel[] = [
      base,
      {
        ...base,
        id: 2,
        model_name: 'image-model',
        quota_type: 1,
        tags: 'chat,Image',
        supported_endpoint_types: ['image-generation'],
      },
      {
        ...base,
        id: 3,
        model_name: 'task-model',
        vendor_name: 'Vendor B',
        tags: 'Video',
        supported_endpoint_types: ['openai-video'],
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
    ]
    const sidebarProps = {
      ...props,
      vendors: [
        { id: 1, name: 'Vendor A' },
        { id: 2, name: 'Vendor B' },
      ],
      tags: ['Chat', 'Image', 'Video'],
    }
    const { rerender } = render(
      <PricingSidebar {...sidebarProps} models={models} />
    )

    expect(
      screen.getByRole('button', { name: /^All Vendors\s*3$/ })
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /^Vendor A\s*2$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Vendor B\s*1$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Chat\s*2$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Chat\s*1$/ })).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Token-based\s*1$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Per Request\s*1$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Task billing\s*1$/ })
    ).toBeVisible()

    rerender(<PricingSidebar {...sidebarProps} models={[models[1]]} />)
    expect(
      screen.getByRole('button', { name: /^All Vendors\s*1$/ })
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /^Vendor A\s*1$/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Vendor B\s*1$/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Chat\s*1$/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Chat\s*0$/ })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Image 1' })).toHaveLength(2)
    expect(
      screen.getByRole('button', { name: /^Token-based\s*0$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Task billing\s*0$/ })
    ).toBeVisible()
  })

  it('changes the token unit and keeps the selected unit pressed when clicked again', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: '/1K' }))
    expect(props.onTokenUnitChange).toHaveBeenCalledWith('K')
    rerender(<PricingToolbar {...props} tokenUnit='K' />)
    const selected = screen.getByRole('button', { name: '/1K' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    await user.click(selected)
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    expect(props.onTokenUnitChange).toHaveBeenCalledTimes(1)
  })

  it('changes the recharge display mode with an accessible selected state', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Recharge' }))
    expect(props.onRechargePriceChange).toHaveBeenCalledWith(true)
    rerender(<PricingToolbar {...props} showRechargePrice />)
    expect(screen.getByRole('button', { name: 'Recharge' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Standard' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('switches to table view with the keyboard and exposes the selected view', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    const tableButton = screen.getByRole('button', { name: 'Table view' })
    tableButton.focus()
    await user.keyboard('{Enter}')
    expect(props.onViewModeChange).toHaveBeenCalledWith('table')
    rerender(<PricingToolbar {...props} viewMode='table' />)
    expect(tableButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Card view' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('selects price sorting from the shared dropdown', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Name' }))
    await user.click(
      screen.getByRole('menuitem', { name: 'Input Price: Low to High' })
    )
    expect(props.onSortChange).toHaveBeenCalledWith('input-price-low')
  })

  it('lists the model order sorts above the name and price sorts', async () => {
    const props = { ...toolbarProps(), sortBy: 'recommended' }
    const user = userEvent.setup()
    render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Recommended' }))
    const [orderGroup, otherGroup] = within(
      await screen.findByRole('menu')
    ).getAllByRole('group')
    expect(
      within(orderGroup)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Recommended', 'Most requests', 'Most tokens'])
    expect(within(otherGroup).getAllByRole('menuitem')[0]).toHaveTextContent(
      'Name'
    )
    await user.click(
      within(orderGroup).getByRole('menuitem', { name: 'Most requests' })
    )
    expect(props.onSortChange).toHaveBeenCalledWith('requests')
  })

  it('opens mobile filters from the left, selects a group, and restores focus on close', async () => {
    const props = {
      ...toolbarProps(),
      groupCategories: [
        { name: 'VIP', icon: 'Claude.Color', groups: ['premium'] },
      ],
    }
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Provider filters' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Provider filters',
    })
    expect(
      within(dialog).getByRole('group', { name: 'VIP' })
    ).toHaveTextContent('premium')
    expect(within(dialog).getByLabelText('Token unit')).toBeInTheDocument()
    expect(
      within(dialog).getByLabelText('Price display mode')
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Table view' })
    ).toBeEnabled()
    expect(dialog).toHaveAttribute('data-side', 'left')
    expect(within(dialog).getByRole('button', { name: 'Reset' })).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: /premium/ }))
    expect(props.onGroupChange).toHaveBeenCalledWith('premium')
    rerender(
      <PricingToolbar
        {...props}
        groupFilter='premium'
        hasActiveFilters
        activeFilterCount={1}
      />
    )
    expect(
      within(dialog).getByRole('button', { name: /premium/ })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(dialog).getByRole('button', { name: 'Reset' }))
    expect(props.onClearFilters).toHaveBeenCalledOnce()
    await user.keyboard('{Escape}')
    expect(
      await screen.findByRole('button', { name: /Provider filters/ })
    ).toHaveFocus()
  })
})
