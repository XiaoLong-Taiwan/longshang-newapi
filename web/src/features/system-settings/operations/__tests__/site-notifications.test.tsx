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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import type { NotificationDestination } from '../site-notifications-api'
import { SiteNotificationsSection } from '../site-notifications-section'

const discord: NotificationDestination = {
  id: 'discord-id',
  name: 'Ops Discord',
  platform: 'discord',
  enabled: false,
  announcements: true,
  request_errors: false,
  has_secret: true,
}
const telegram: NotificationDestination = {
  id: 'telegram-id',
  name: 'Ops Telegram',
  platform: 'telegram',
  enabled: true,
  announcements: true,
  request_errors: false,
  chat_id: '-12345',
  has_secret: true,
}
const botToken = `12345:${'a'.repeat(35)}`

function destinationsResponse(destinations: NotificationDestination[]) {
  return { data: { success: true, data: destinations } }
}

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <SiteNotificationsSection />
      </SettingsPageProvider>
    </>
  )
}

function renderSettings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <Fixture />
    </QueryClientProvider>
  )
  return userEvent.setup()
}

test('a pending fetch shows loading and a failed fetch can be retried to the empty state', async () => {
  const request = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { success: false, message: 'Load failed' } })
    .mockResolvedValueOnce(destinationsResponse([]))
  const user = renderSettings()
  expect(screen.getByRole('status')).toHaveTextContent('Loading...')

  await user.click(await screen.findByRole('button', { name: 'Retry' }))

  expect(
    await screen.findByText('No notification destinations yet')
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Add destination' })).toBeEnabled()
  expect(request).toHaveBeenCalledTimes(2)
})

test('a new Telegram destination is added independently and uses its server ID after saving', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(destinationsResponse([discord]))
  const put = vi.spyOn(api, 'put').mockResolvedValue(
    destinationsResponse([
      discord,
      {
        ...telegram,
        announcements: false,
        request_errors: true,
      },
    ])
  )
  const user = renderSettings()
  const discordRow = within(
    await screen.findByRole('group', { name: discord.name })
  )
  expect(discordRow.getByLabelText('Webhook URL')).toHaveValue('')
  expect(discordRow.getByRole('switch', { name: 'Enabled' })).not.toBeChecked()

  await user.click(screen.getByRole('button', { name: 'Add destination' }))
  const newRow = within(
    screen.getByRole('group', { name: 'Notification destination' })
  )
  expect(newRow.getByRole('textbox', { name: 'Name' })).toHaveFocus()
  await user.type(newRow.getByRole('textbox', { name: 'Name' }), telegram.name)
  await user.selectOptions(
    newRow.getByRole('combobox', { name: 'Platform' }),
    'telegram'
  )
  await user.type(newRow.getByLabelText('Bot Token'), botToken)
  await user.type(newRow.getByRole('textbox', { name: 'Chat ID' }), '-12345')
  const announcements = newRow.getByRole('switch', {
    name: 'Announcement sync',
  })
  announcements.focus()
  await user.keyboard(' ')
  await user.click(newRow.getByRole('switch', { name: 'Request errors' }))
  expect(
    discordRow.getByRole('switch', { name: 'Announcement sync' })
  ).toBeChecked()
  expect(
    newRow.getByRole('button', { name: 'Send test notification' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/site-notifications/', {
      destinations: [
        {
          id: discord.id,
          name: discord.name,
          platform: 'discord',
          enabled: false,
          announcements: true,
          request_errors: false,
        },
        {
          id: '',
          name: telegram.name,
          platform: 'telegram',
          enabled: true,
          announcements: false,
          request_errors: true,
          chat_id: '-12345',
          secret: botToken,
        },
      ],
    })
  )
  const savedRow = within(
    await screen.findByRole('group', { name: telegram.name })
  )
  expect(savedRow.getByLabelText('Bot Token')).toHaveValue('')
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  await user.click(
    savedRow.getByRole('button', { name: 'Send test notification' })
  )
  expect(post).toHaveBeenCalledWith('/api/site-notifications/test', {
    id: telegram.id,
  })
})

test('a new Discord destination rejects a non-Discord URL and saves a webhook URL', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(destinationsResponse([]))
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue(destinationsResponse([discord]))
  const user = renderSettings()
  await user.click(
    await screen.findByRole('button', { name: 'Add destination' })
  )
  await user.type(screen.getByRole('textbox', { name: 'Name' }), discord.name)
  const webhook = screen.getByLabelText('Webhook URL')
  await user.type(webhook, 'https://example.com/not-a-webhook')
  const save = screen.getByRole('button', { name: 'Save Changes' })

  await user.click(save)
  expect(await screen.findByText('Invalid Webhook URL')).toBeVisible()
  expect(webhook).toBeInvalid()
  expect(put).not.toHaveBeenCalled()

  const webhookUrl = `https://discord.com/api/webhooks/12345/${'a'.repeat(20)}`
  await user.clear(webhook)
  await user.type(webhook, webhookUrl)
  await user.click(save)

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/site-notifications/', {
      destinations: [
        {
          id: '',
          name: discord.name,
          platform: 'discord',
          enabled: true,
          announcements: true,
          request_errors: false,
          secret: webhookUrl,
        },
      ],
    })
  )
})

test('changing a saved platform requires its own valid token and chat ID', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(destinationsResponse([discord]))
  const put = vi.spyOn(api, 'put')
  const user = renderSettings()
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Platform' }),
    'telegram'
  )
  const save = screen.getByRole('button', { name: 'Save Changes' })

  await user.click(save)
  expect(await screen.findByLabelText('Bot Token')).toBeInvalid()
  expect(screen.getByRole('textbox', { name: 'Chat ID' })).toBeInvalid()
  expect(
    screen.getByRole('button', { name: 'Send test notification' })
  ).toBeDisabled()
  await user.type(screen.getByLabelText('Bot Token'), 'wrong-token')
  await user.type(
    screen.getByRole('textbox', { name: 'Chat ID' }),
    'wrong-chat'
  )
  await user.click(save)

  expect(await screen.findByText('Invalid Telegram bot token')).toBeVisible()
  expect(screen.getByText('Invalid Telegram chat ID')).toBeVisible()
  expect(put).not.toHaveBeenCalled()
})

test('a saved disabled destination can be tested and a delivery failure is reported', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(destinationsResponse([discord]))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: false, message: 'Delivery failed' } })
  const reportError = vi.spyOn(toast, 'error')
  const user = renderSettings()

  const send = await screen.findByRole('button', {
    name: 'Send test notification',
  })
  expect(send).toBeEnabled()
  await user.click(send)

  expect(post).toHaveBeenCalledWith('/api/site-notifications/test', {
    id: discord.id,
  })
  await waitFor(() =>
    expect(reportError).toHaveBeenCalledWith('Delivery failed')
  )
  expect(
    await screen.findByRole('button', { name: 'Send test notification' })
  ).toBeEnabled()
})

test('removing a row keeps the other destination and disables tests until save', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(
    destinationsResponse([discord, telegram])
  )
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue(destinationsResponse([telegram]))
  const user = renderSettings()
  const row = within(await screen.findByRole('group', { name: discord.name }))

  await user.click(row.getByRole('button', { name: 'Remove' }))

  expect(
    screen.queryByRole('group', { name: discord.name })
  ).not.toBeInTheDocument()
  const remaining = within(screen.getByRole('group', { name: telegram.name }))
  expect(remaining.getByRole('textbox', { name: 'Chat ID' })).toHaveValue(
    telegram.chat_id
  )
  expect(
    remaining.getByRole('button', { name: 'Send test notification' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/site-notifications/', {
      destinations: [
        {
          id: telegram.id,
          name: telegram.name,
          platform: 'telegram',
          enabled: true,
          announcements: true,
          request_errors: false,
          chat_id: telegram.chat_id,
        },
      ],
    })
  )
})

test('template fields save independently by destination and event and the selected sample is sent', async () => {
  const initial = {
    ...discord,
    templates: { announcement: { title: 'News', body: '{{content}}' } },
  }
  const templates = {
    announcement: { title: 'News' },
    request_error: { body: '{{method}} {{route}}' },
    test: { title: 'Check' },
  }
  vi.spyOn(api, 'get').mockResolvedValue(
    destinationsResponse([initial, telegram])
  )
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue(
      destinationsResponse([{ ...discord, templates }, telegram])
    )
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const user = renderSettings()
  const row = within(await screen.findByRole('group', { name: discord.name }))
  const other = within(screen.getByRole('group', { name: telegram.name }))
  const toggle = row.getByRole('button', { name: 'Notification templates' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  toggle.focus()
  await user.keyboard(' ')
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(
    other.getByRole('button', { name: 'Notification templates' })
  ).toHaveAttribute('aria-expanded', 'false')
  expect(row.getByText('{{request_id}}')).toBeVisible()

  const announcement = within(row.getByRole('group', { name: 'Announcements' }))
  const requestError = within(
    row.getByRole('group', { name: 'Request errors' })
  )
  const testMessage = within(row.getByRole('group', { name: 'Test message' }))
  await user.clear(announcement.getByRole('textbox', { name: 'Template body' }))
  await user.click(requestError.getByRole('textbox', { name: 'Template body' }))
  await user.paste('{{method}} {{route}}')
  await user.type(
    testMessage.getByRole('textbox', { name: 'Template title' }),
    'Check'
  )
  expect(
    row.getByRole('combobox', { name: 'Test notification event' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/site-notifications/', {
      destinations: [
        { ...discord, has_secret: undefined, templates },
        { ...telegram, has_secret: undefined },
      ],
    })
  )
  const savedRow = within(screen.getByRole('group', { name: discord.name }))
  const event = savedRow.getByRole('combobox', {
    name: 'Test notification event',
  })
  await waitFor(() => expect(event).toBeEnabled())
  expect(event).toHaveValue('test')
  await user.selectOptions(event, 'request_error')
  await user.click(
    savedRow.getByRole('button', { name: 'Send test notification' })
  )
  expect(post).toHaveBeenCalledWith('/api/site-notifications/test', {
    id: discord.id,
    event: 'request_error',
  })
})

test('saving reopens a collapsed template with invalid values', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(destinationsResponse([discord]))
  const put = vi.spyOn(api, 'put')
  const user = renderSettings()
  const toggle = await screen.findByRole('button', {
    name: 'Notification templates',
  })
  await user.click(toggle)
  const announcement = within(
    screen.getByRole('group', { name: 'Announcements' })
  )
  const title = announcement.getByRole('textbox', { name: 'Template title' })
  await user.click(title)
  await user.paste('📣'.repeat(257))
  const body = announcement.getByRole('textbox', { name: 'Template body' })
  await user.click(body)
  await user.paste('{{unknown}}')
  await user.click(toggle)
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))

  expect(
    await screen.findByText('Site notification template title is too long')
  ).toBeVisible()
  expect(
    screen.getByText('Unknown site notification template variable')
  ).toBeVisible()
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(put).not.toHaveBeenCalled()
})

test('a failed save preserves changes so the administrator can retry', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(destinationsResponse([discord]))
  vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: false, message: 'Save failed' },
  })
  const reportError = vi.spyOn(toast, 'error')
  const user = renderSettings()
  const name = await screen.findByRole('textbox', { name: 'Name' })
  await user.type(name, ' Backup')

  await user.click(screen.getByRole('button', { name: 'Save Changes' }))

  await waitFor(() => expect(reportError).toHaveBeenCalledWith('Save failed'))
  expect(name).toHaveValue('Ops Discord Backup')
  expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
})

test('at 30 saved destinations the add action is disabled', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(
    destinationsResponse(
      Array.from({ length: 30 }, (_, index) => ({
        ...discord,
        id: `destination-${index}`,
        name: `Destination ${index}`,
      }))
    )
  )
  renderSettings()

  expect(
    await screen.findByRole(
      'button',
      { name: 'Add destination' },
      { timeout: 30000 }
    )
  ).toBeDisabled()
}, 60000)
