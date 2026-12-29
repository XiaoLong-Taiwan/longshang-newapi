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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ProfileHeader } from '../components/profile-header'
import type { UserProfile } from '../types'

const profile: UserProfile = {
  id: 7,
  username: 'alice',
  display_name: 'A long display name '.repeat(8),
  email: 'alice@example.com',
  role: 1,
  group: 'A-long-group-name'.repeat(12),
  quota: 1000000,
  used_quota: 500000,
  request_count: 42,
  status: 1,
  aff_count: 0,
  aff_quota: 0,
  aff_history_quota: 0,
  created_time: 0,
}

describe('profile header responsive layout', () => {
  it('keeps long account details readable without detached separators on mobile', () => {
    render(<ProfileHeader profile={profile} loading={false} />)
    const heading = screen.getByRole('heading', {
      name: profile.display_name.trim(),
    })
    expect(heading).toHaveClass('max-w-full', 'wrap-anywhere')
    expect(heading).not.toHaveClass('truncate')
    expect(screen.getByText(profile.group)).toHaveClass(
      'min-w-0',
      'wrap-anywhere'
    )
    expect(heading.parentElement).toHaveClass('flex-wrap', 'min-w-0')
    expect(screen.getByText('@alice')).toHaveClass('wrap-anywhere')
    expect(screen.getByText('alice@example.com')).toHaveClass('wrap-anywhere')
    expect(screen.queryByText('•')).not.toBeInTheDocument()
  })

  it('keeps the ID easy to copy when email and group are absent', async () => {
    const user = userEvent.setup()
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    try {
      render(
        <ProfileHeader
          profile={{ ...profile, display_name: '', email: '', group: '' }}
          loading={false}
        />
      )
      expect(screen.getByRole('heading', { name: 'alice' })).toBeVisible()
      const copy = screen.getByRole('button', { name: /Copy User ID/ })
      expect(copy).toHaveTextContent('7')
      await user.tab()
      expect(copy).toHaveFocus()
      await user.keyboard('{Enter}')
      expect(write).toHaveBeenCalledWith('7')
    } finally {
      write.mockRestore()
    }
  })

  it.each([true, false])(
    'gives the balance a full row above two mobile metrics and restores three desktop columns (loading %s)',
    (loading) => {
      const { container } = render(
        <ProfileHeader
          profile={{ ...profile, request_count: 88243 }}
          loading={loading}
        />
      )
      const stats = container.querySelector('dl')
      expect(stats).toHaveClass(
        'flex-wrap',
        '@xl/stats:grid',
        '@xl/stats:grid-cols-3'
      )
      expect(stats?.children).toHaveLength(3)
      expect(stats?.firstElementChild).toHaveClass('first:basis-full')
      if (loading) {
        expect(screen.queryByRole('heading')).not.toBeInTheDocument()
        expect(screen.queryByText('88,243')).not.toBeInTheDocument()
        return
      }
      expect(stats?.firstElementChild).toHaveTextContent('Current Balance')
      expect(screen.getByText('Total Usage')).toBeVisible()
      expect(screen.getByText('API Requests')).toBeVisible()
      expect(screen.getByText('88,243')).toHaveClass('whitespace-nowrap')
      expect(screen.getByText('Remaining quota')).toHaveClass(
        'hidden',
        '@xl/stats:block'
      )
    }
  )

  it('lets a long request count take more than half the row without truncating its digits', () => {
    render(
      <ProfileHeader
        profile={{ ...profile, request_count: 12345678901234 }}
        loading={false}
      />
    )
    const requests = screen.getByText('12,345,678,901,234')
    expect(requests).toHaveClass('whitespace-nowrap')
    expect(requests).not.toHaveClass('truncate')
    expect(requests.parentElement).toHaveClass('flex-1', 'max-w-full')
    expect(requests.parentElement).not.toHaveClass('min-w-0')
  })

  it('renders no profile information when loading completes without a profile', () => {
    const { container } = render(
      <ProfileHeader profile={null} loading={false} />
    )
    expect(container).toBeEmptyDOMElement()
  })
})
