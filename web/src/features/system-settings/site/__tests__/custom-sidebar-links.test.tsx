import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'

import { NavGroup } from '@/components/layout/components/nav-group'
import { SidebarProvider } from '@/components/ui/sidebar'
import { useSidebarData } from '@/hooks/use-sidebar-data'
import { api } from '@/lib/api'
import {
  parseCustomSidebarGroups,
  serializeCustomSidebarGroups,
  type CustomSidebarGroup,
} from '@/lib/custom-sidebar-links'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { CustomSidebarLinksSection } from '../custom-sidebar-links-section'

function Fixture(props: { groups: CustomSidebarGroup[] }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <CustomSidebarLinksSection
          groups={props.groups}
          initialSerialized={serializeCustomSidebarGroups(props.groups)}
        />
      </SettingsPageProvider>
    </>
  )
}

function renderSettings(groups: CustomSidebarGroup[] = []) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture groups={groups} />
    </QueryClientProvider>
  )
  return userEvent.setup()
}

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
  await user.type(screen.getByLabelText('Button name'), 'Telegram 官方群組')
  await user.type(screen.getByLabelText('URL'), 'https://t.me/community')
  await user.click(screen.getAllByLabelText('Icon', { exact: true })[1])
  await user.click(screen.getByRole('option', { name: 'Telegram' }))
  await user.selectOptions(screen.getAllByLabelText('Icon color')[1], 'black')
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
              label: 'Telegram 官方群組',
              url: 'https://t.me/community',
              icon: 'telegram',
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
            icon: 'qq',
            iconColor: 'black',
          },
          {
            label: '微信',
            url: 'https://weixin.qq.com',
            icon: 'wechat',
            iconColor: 'auto',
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
  expect(
    within(link).getByRole('presentation', { hidden: true })
  ).toHaveAttribute('src', '/icons/social/qq-black.svg')
  expect(screen.queryByText('Empty category')).not.toBeInTheDocument()
  expect(
    screen
      .getAllByRole('presentation', { hidden: true })
      .map((img) => img.getAttribute('src'))
  ).toContain('/icons/social/discord-white.svg')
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
  const icon = screen.getAllByLabelText('Icon', { exact: true })[1]
  await user.type(icon, 'data:image/svg+xml,invalid')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(icon).toHaveAttribute('aria-invalid', 'true'))
  expect(put).not.toHaveBeenCalled()
  await user.clear(icon)
  await user.type(icon, 'https://example.com/help.svg')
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
            },
          ],
        },
      ]),
    })
  )
})
