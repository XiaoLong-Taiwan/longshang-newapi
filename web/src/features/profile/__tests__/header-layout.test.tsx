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
import { describe, expect, it } from 'vitest'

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
  it('stacks statistics on mobile and wraps badges around a long display name', () => {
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
    const balance = screen.getByText('Current Balance')
    expect(balance.parentElement?.parentElement?.parentElement).toHaveClass(
      'grid-cols-1',
      'sm:grid-cols-3'
    )
    expect(screen.getByText('API Requests')).toBeInTheDocument()
    expect(screen.getByText('Total Usage')).toBeInTheDocument()
    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
  })

  it('uses the same responsive statistics arrangement while loading', () => {
    const { container } = render(<ProfileHeader profile={null} loading />)
    expect(container.querySelector('.grid')).toHaveClass(
      'grid-cols-1',
      'sm:grid-cols-3'
    )
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('renders no profile information when loading completes without a profile', () => {
    const { container } = render(
      <ProfileHeader profile={null} loading={false} />
    )
    expect(container).toBeEmptyDOMElement()
  })
})
