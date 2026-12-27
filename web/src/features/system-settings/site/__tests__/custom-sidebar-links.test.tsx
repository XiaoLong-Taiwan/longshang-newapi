import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { expect, test, vi } from 'vitest'

import { IconGithub } from '@/assets/brand-icons'
import { CustomSidebarIcon } from '@/components/custom-sidebar-icon'
import { NavGroup } from '@/components/layout/components/nav-group'
import { SidebarProvider } from '@/components/ui/sidebar'
import { useSidebarData } from '@/hooks/use-sidebar-data'
import zhTW from '@/i18n/locales/zh-TW.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import {
  parseCustomSidebarGroups,
  serializeCustomSidebarGroups,
  type CustomSidebarGroup,
} from '@/lib/custom-sidebar-links'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { CustomSidebarLinksSection } from '../custom-sidebar-links-section'
import { getSiteSectionNavItems } from '../section-registry'

test.each([
  ['zh', zh, '自定义链接'],
  ['zh-TW', zhTW, '自訂連結'],
] as const)(
  'uses the short Chinese label in navigation and settings with %s',
  async (language, resources, label) => {
    const instance = createInstance()
    await instance.init({ lng: language, resources: { [language]: resources } })
    const client = new QueryClient()
    render(
      <I18nextProvider i18n={instance}>
        <QueryClientProvider client={client}>
          <Fixture groups={[]} />
        </QueryClientProvider>
      </I18nextProvider>
    )
    expect(screen.getByRole('heading', { name: label })).toBeVisible()
    expect(
      getSiteSectionNavItems(instance.t).find((item) =>
        item.url.endsWith('/custom-sidebar-links')
      )?.title
    ).toBe(label)
    client.clear()
  }
)

function Fixture(props: {
  groups: CustomSidebarGroup[]
  overviewTitle?: string
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider
        actionsContainer={container}
        suppressSectionHeader={false}
      >
        <CustomSidebarLinksSection value={JSON.stringify(props)} />
      </SettingsPageProvider>
    </>
  )
}

function renderSettings(
  groups: CustomSidebarGroup[] = [],
  overviewTitle?: string
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture groups={groups} overviewTitle={overviewTitle} />
    </QueryClientProvider>
  )
  return userEvent.setup()
}

test('editing only the overview title saves it alongside the original categories', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const groups: CustomSidebarGroup[] = [
    {
      label: 'Community',
      links: [
        {
          label: 'Help',
          url: 'https://example.com',
          icon: 'telegram',
          displayLocation: 'both',
          overviewIcon: 'discord',
        },
      ],
    },
  ]
  const user = renderSettings(groups)
  const title = screen.getByRole('textbox', { name: 'Overview panel title' })
  expect(title).toHaveAttribute('placeholder', 'Custom links')
  await user.type(title, '  官方社群  ')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  const saved = put.mock.calls[0][1] as { key: string; value: string }
  expect(saved.key).toBe('CustomSidebarLinks')
  expect(JSON.parse(saved.value)).toEqual({ overviewTitle: '官方社群', groups })
})

test('reset restores the saved overview title and clearing it restores the default', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings([{ label: 'Community', links: [] }], '官方社群')
  const title = screen.getByRole('textbox', { name: 'Overview panel title' })
  expect(title).toHaveValue('官方社群')
  await user.clear(title)
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(title).toHaveValue('官方社群')
  await user.clear(title)
  await user.type(title, '  ')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomSidebarLinks',
      value: '{"groups":[{"label":"Community","links":[]}]}',
    })
  )
})

test('reorders links and categories from their handles and saves each link with its own data', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const community: CustomSidebarGroup = {
    label: 'Community',
    links: [
      {
        label: 'Discord',
        url: 'https://discord.com',
        icon: 'discord',
        overviewIcon: 'https://example.com/discord.png',
        displayLocation: 'both',
      },
      { label: 'Telegram', url: 'https://t.me/community', icon: 'telegram' },
    ],
  }
  const support: CustomSidebarGroup = {
    label: 'Support',
    links: [{ label: 'Help', url: 'https://example.com/help' }],
  }
  const user = renderSettings([community, support])

  const linkHandle = screen.getByRole('button', {
    name: 'Drag Telegram to reorder',
  })
  expect(linkHandle).toHaveClass('touch-none', 'cursor-grab')
  linkHandle.focus()
  await user.keyboard('{ArrowUp}')
  expect(
    screen
      .getAllByLabelText('Button name')
      .map((input) => (input as HTMLInputElement).value)
  ).toEqual(['Telegram', 'Discord', 'Help'])

  screen.getByRole('button', { name: 'Drag Support to reorder' }).focus()
  await user.keyboard('{ArrowUp}')
  expect(
    screen
      .getAllByLabelText('Category name')
      .map((input) => (input as HTMLInputElement).value)
  ).toEqual(['Support', 'Community'])
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomSidebarLinks',
      value: serializeCustomSidebarGroups([
        support,
        { ...community, links: [community.links[1], community.links[0]] },
      ]),
    })
  )

  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(
    screen
      .getAllByLabelText('Category name')
      .map((input) => (input as HTMLInputElement).value)
  ).toEqual(['Community', 'Support'])
  expect(
    screen
      .getAllByLabelText('Button name')
      .map((input) => (input as HTMLInputElement).value)
  ).toEqual(['Discord', 'Telegram', 'Help'])
})

test('keeps single categories and links in place when moving past either boundary', async () => {
  const user = renderSettings([
    {
      label: 'Support',
      links: [{ label: 'Help', url: 'https://example.com/help' }],
    },
  ])
  for (const name of ['Support', 'Help']) {
    screen.getByRole('button', { name: `Drag ${name} to reorder` }).focus()
    await user.keyboard('{ArrowUp}{ArrowDown}')
  }
  expect(screen.getByLabelText('Category name')).toHaveValue('Support')
  expect(screen.getByLabelText('Button name')).toHaveValue('Help')
  expect(screen.getByLabelText('URL')).toHaveValue('https://example.com/help')
})

test('admins can name a category and button, select social icons and colors, and save them', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings()
  await user.click(screen.getByRole('button', { name: 'Add category' }))
  await user.type(screen.getByLabelText('Category name'), '官方社群')
  await user.click(screen.getByLabelText('Icon'))
  await user.click(screen.getByRole('option', { name: 'Discord' }))
  await user.selectOptions(screen.getByLabelText('Icon color'), 'white')
  await user.click(screen.getByRole('button', { name: 'Add link' }))
  await user.type(screen.getByLabelText('Button name'), 'LINE 官方群組')
  await user.type(screen.getByLabelText('URL'), 'https://line.me/community')
  await user.click(screen.getByLabelText('Sidebar icon'))
  await user.click(screen.getByRole('option', { name: 'LINE' }))
  await user.selectOptions(screen.getByLabelText('Sidebar icon color'), 'black')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomSidebarLinks',
      value: serializeCustomSidebarGroups([
        {
          label: '官方社群',
          icon: 'discord',
          iconColor: 'white',
          links: [
            {
              label: 'LINE 官方群組',
              url: 'https://line.me/community',
              icon: 'line',
              iconColor: 'black',
            },
          ],
        },
      ]),
    })
  )
})

test('legacy links can be renamed and reset while invalid URLs prevent saving', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings(
    parseCustomSidebarGroups(
      '[{"label":"QQ 官方群組","url":"https://qm.qq.com/q/community"}]'
    )
  )
  await user.clear(screen.getByLabelText('Button name'))
  await user.type(screen.getByLabelText('Button name'), 'Help')
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(screen.getByLabelText('Button name')).toHaveValue('QQ 官方群組')
  await user.clear(screen.getByLabelText('URL'))
  await user.type(screen.getByLabelText('URL'), 'javascript:alert(1)')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(screen.getByLabelText('URL')).toHaveAttribute('aria-invalid', 'true')
  )
  expect(put).not.toHaveBeenCalled()
})

test('deleting the first category keeps the remaining category links and supports clearing everything', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings([
    {
      label: 'Community',
      links: [{ label: 'Discord', url: 'https://discord.com' }],
    },
    { label: 'Support', links: [{ label: 'QQ', url: 'https://qq.com' }] },
  ])
  await user.click(
    screen.getAllByRole('button', { name: 'Delete category' })[0]
  )
  expect(screen.getByLabelText('Category name')).toHaveValue('Support')
  expect(screen.getByLabelText('Button name')).toHaveValue('QQ')
  await user.click(screen.getByRole('button', { name: 'Delete link' }))
  expect(screen.queryByLabelText('Button name')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Delete category' }))
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomSidebarLinks',
      value: '{"groups":[]}',
    })
  )
})

test('failed saves preserve names for a successful retry', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({ data: { success: false, message: 'Save failed' } })
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings([{ label: 'Community', links: [] }])
  await user.type(screen.getByLabelText('Category name'), ' links')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
  )
  expect(screen.getByLabelText('Category name')).toHaveValue('Community links')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
})

function SidebarFixture() {
  const data = useSidebarData()
  return (
    <SidebarProvider>
      {data.navGroups
        .filter((group) => group.id?.startsWith('custom-links'))
        .map((group) => (
          <NavGroup key={group.id} {...group} />
        ))}
    </SidebarProvider>
  )
}

test('legacy social URLs, presets and account buttons share the same monochrome artwork', () => {
  render(
    <>
      <CustomSidebarIcon name='/icons/social/github-white.svg' color='white' />
      <CustomSidebarIcon name='github' color='black' />
      <CustomSidebarIcon name='line' color='auto' />
      <IconGithub />
    </>
  )
  const [legacy, github, line] = screen.getAllByRole('presentation', {
    hidden: true,
  })
  const source = github.getAttribute('src') ?? ''
  expect(legacy).toHaveAttribute('src', source)
  expect(legacy).toHaveClass('brightness-0', 'invert')
  expect(github).toHaveClass('brightness-0')
  expect(line).toHaveClass('dark:invert')
  const path = screen.getByRole('img', { name: 'GitHub' }).querySelector('path')
  expect(decodeURIComponent(source)).toContain(`d="${path?.getAttribute('d')}"`)
})

test('saved categories render their names and black or white SVG icons on external sidebar links', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(['status'], {
    CustomSidebarLinks: serializeCustomSidebarGroups([
      {
        label: '官方社群',
        icon: 'discord',
        iconColor: 'white',
        links: [
          {
            label: 'QQ 官方群組',
            url: 'https://qm.qq.com/q/community',
            overviewIcon: 'https://example.com/overview.png',
            displayLocation: 'both',
            icon: 'qq',
            iconColor: 'black',
          },
          {
            label: '微信',
            url: 'https://weixin.qq.com',
            icon: 'wechat',
            iconColor: 'auto',
          },
          {
            label: '文件',
            url: 'https://example.com/docs',
            icon: 'docs',
            iconColor: 'white',
          },
          {
            label: 'Support',
            url: 'https://example.com/support',
            icon: 'https://example.com/support.svg',
          },
          {
            label: 'Status only in overview',
            url: 'https://status.example.com',
            displayLocation: 'overview',
          },
        ],
      },
      { label: 'Empty category', links: [] },
    ]),
  })
  const route = createRootRoute({ component: SidebarFixture })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  expect(await screen.findByText('官方社群')).toBeVisible()
  const link = screen.getByRole('link', { name: 'QQ 官方群組' })
  expect(link).toHaveAttribute('href', 'https://qm.qq.com/q/community')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  const qq = within(link).getByRole('presentation', { hidden: true })
  expect(qq).toHaveAttribute(
    'src',
    expect.stringMatching(/^data:image\/svg\+xml/)
  )
  expect(qq).toHaveClass('brightness-0')
  expect(qq).not.toHaveClass('invert')
  expect(qq).not.toHaveClass('dark:invert')
  const category = screen
    .getByText('官方社群')
    .parentElement?.querySelector('img')
  expect(category).toHaveAttribute(
    'src',
    expect.stringMatching(/^data:image\/svg\+xml/)
  )
  expect(category).toHaveClass('brightness-0', 'invert')
  const support = screen.getByRole('link', { name: 'Support' })
  const image = within(support).getByRole('presentation', { hidden: true })
  expect(image).toHaveAttribute('src', 'https://example.com/support.svg')
  expect(image).toHaveAttribute('loading', 'eager')
  expect(image).toHaveAttribute('referrerpolicy', 'no-referrer')
  const docs = screen.getByRole('link', { name: '文件' })
  expect(docs.querySelector('svg')).toHaveClass('text-white')
  expect(screen.queryByText('Empty category')).not.toBeInTheDocument()
  expect(screen.queryByText('Status only in overview')).not.toBeInTheDocument()
})

test('custom SVG URLs can be saved and unsafe image schemes show a field error', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings([
    {
      label: 'Support',
      links: [{ label: 'Help', url: 'https://example.com' }],
    },
  ])
  const icon = screen.getByLabelText('Sidebar icon')
  await user.type(icon, 'data:image/svg+xml,invalid')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(icon).toHaveAttribute('aria-invalid', 'true'))
  expect(put).not.toHaveBeenCalled()
  await user.clear(icon)
  await user.paste('https://example.com/help.svg')
  await user.selectOptions(
    screen.getByLabelText('Sidebar icon color'),
    'original'
  )
  const preview = screen.getByRole('presentation', { hidden: true })
  expect(preview).toHaveAttribute('src', 'https://example.com/help.svg')
  expect(preview).toHaveAttribute('loading', 'lazy')
  expect(preview).not.toHaveClass('brightness-0')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomSidebarLinks',
      value: serializeCustomSidebarGroups([
        {
          label: 'Support',
          links: [
            {
              label: 'Help',
              url: 'https://example.com',
              icon: 'https://example.com/help.svg',
              iconColor: 'original',
            },
          ],
        },
      ]),
    })
  )
})

test('custom overview icon URLs can be saved independently from the sidebar icon', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings([
    {
      label: 'Support',
      links: [
        {
          label: 'Help',
          url: 'https://example.com',
          displayLocation: 'both',
          icon: 'github',
          iconColor: 'white',
        },
      ],
    },
  ])
  const overviewIcon = screen.getByLabelText('Overview icon')
  await user.click(overviewIcon)
  await user.paste('https://example.com/overview-icon.svg')
  await user.tab()
  expect(screen.getByLabelText('Sidebar icon')).toHaveValue('GitHub')
  const preview = screen
    .getAllByRole('presentation', { hidden: true })
    .find(
      (image) =>
        image.getAttribute('src') === 'https://example.com/overview-icon.svg'
    )
  expect(preview).toBeVisible()
  expect(preview).not.toHaveClass('brightness-0')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomSidebarLinks',
      value: serializeCustomSidebarGroups([
        {
          label: 'Support',
          links: [
            {
              label: 'Help',
              url: 'https://example.com',
              icon: 'github',
              iconColor: 'white',
              displayLocation: 'both',
              overviewIcon: 'https://example.com/overview-icon.svg',
            },
          ],
        },
      ]),
    })
  )
})

test('the two location switches share one URL and preserve independent icons', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const link = {
    label: 'Help',
    url: 'https://example.com',
    icon: 'line',
    overviewIcon: 'discord',
  }
  const legacy = { ...link, overviewUrl: 'https://example.com/old' }
  const user = renderSettings([{ label: 'Support', links: [legacy] }])
  expect(screen.queryByLabelText('Overview URL')).not.toBeInTheDocument()
  const url = screen.getByLabelText('URL')
  expect(url).toHaveValue(link.url)
  expect(url.closest('[data-slot="form-item"]')).toHaveClass('sm:col-span-2')
  const locations = screen.getByRole('group', { name: 'Display location' })
  const sidebar = within(locations).getByRole('switch', { name: 'Sidebar' })
  const overview = within(locations).getByRole('switch', { name: 'Overview' })
  expect(sidebar.closest('.flex-wrap')).toContainElement(overview)
  expect(sidebar).toBeChecked()
  expect(overview).not.toBeChecked()
  overview.focus()
  await user.keyboard(' ')
  expect(sidebar).toBeChecked()
  expect(overview).toBeChecked()
  await user.click(sidebar)
  expect(sidebar).not.toBeChecked()
  expect(overview).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  const saved = put.mock.calls[0][1] as { value: string }
  expect(JSON.parse(saved.value).groups[0].links).toEqual([
    { ...link, displayLocation: 'overview' },
  ])
})

test('turning both locations off keeps the link and lets it be enabled again', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const link = { label: 'Help', url: 'https://example.com' }
  const user = renderSettings([
    { label: 'Support', links: [{ ...link, displayLocation: 'both' }] },
  ])
  const sidebar = screen.getByRole('switch', { name: 'Sidebar' })
  const overview = screen.getByRole('switch', { name: 'Overview' })
  expect(sidebar).toBeChecked()
  expect(overview).toBeChecked()
  await user.click(overview)
  await user.click(sidebar)
  expect(sidebar).not.toBeChecked()
  expect(overview).not.toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  const saved = put.mock.calls[0][1] as { value: string }
  expect(JSON.parse(saved.value).groups[0].links).toEqual([
    { ...link, displayLocation: 'none' },
  ])
  await user.click(sidebar)
  expect(sidebar).toBeChecked()
  expect(overview).not.toBeChecked()
})
