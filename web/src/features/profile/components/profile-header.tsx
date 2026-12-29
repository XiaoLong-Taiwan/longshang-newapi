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
import { Mail, UsersRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { AccountStats } from '@/components/account-stats'
import { CopyButton } from '@/components/copy-button'
import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { getRoleLabel } from '@/lib/roles'

import { getDisplayName } from '../lib'
import type { UserProfile } from '../types'

interface ProfileHeaderProps {
  profile: UserProfile | null
  loading: boolean
}

export function ProfileHeader(props: ProfileHeaderProps) {
  const { t } = useTranslation()
  const profile = props.loading ? null : props.profile
  if (!props.loading && !profile) return null

  const displayName = getDisplayName(profile ?? undefined)
  const avatarName = profile?.username || displayName

  return (
    <Card data-card-hover='false' className='gap-0 py-0'>
      <CardContent
        aria-busy={props.loading}
        className='bg-accent/30 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 p-4 sm:gap-x-4 sm:gap-y-2 sm:p-7'
      >
        {profile ? (
          <>
            <Avatar className='ring-background row-span-2 size-12 ring-2 sm:size-16 sm:ring-4'>
              <AvatarFallback
                className='font-semibold text-white sm:text-lg'
                style={getUserAvatarStyle(avatarName)}
              >
                {getUserAvatarFallback(avatarName)}
              </AvatarFallback>
            </Avatar>
            <div className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
              <h1 className='max-w-full text-lg font-semibold tracking-tight wrap-anywhere sm:text-2xl'>
                {displayName}
              </h1>
              <StatusBadge
                label={getRoleLabel(profile.role)}
                variant='neutral'
                className='bg-muted h-auto py-0.5 text-xs'
                copyable={false}
              />
            </div>
            <div className='text-muted-foreground contents text-xs sm:flex sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-2 sm:text-sm'>
              <div className='flex min-w-0 flex-wrap items-center gap-x-2'>
                <span className='min-w-0 wrap-anywhere'>
                  @{profile.username}
                </span>
                <CopyButton
                  value={String(profile.id)}
                  size='sm'
                  aria-label={t('Copy {{field}}', {
                    field: `${t('User ID')} ${profile.id}`,
                  })}
                  className='text-primary hover:bg-primary/10 hover:text-primary h-auto min-h-9 max-w-full gap-1 px-2 text-xs whitespace-normal sm:min-h-7'
                  iconClassName='size-3.5'
                >
                  <span className='min-w-0 wrap-anywhere'>
                    {t('User ID')} {profile.id}
                  </span>
                </CopyButton>
              </div>
              {(profile.email || profile.group) && (
                <div className='col-span-full mt-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 sm:contents'>
                  {profile.email && (
                    <div className='flex min-w-0 items-center gap-1.5'>
                      <Mail aria-hidden className='size-3.5 shrink-0' />
                      <span className='sr-only'>{t('Email')}</span>
                      <span className='min-w-0 wrap-anywhere'>
                        {profile.email}
                      </span>
                    </div>
                  )}
                  {profile.group && (
                    <div className='flex min-w-0 items-center gap-1.5'>
                      <UsersRound aria-hidden className='size-3.5 shrink-0' />
                      <span className='sr-only'>{t('User group')}</span>
                      <span className='min-w-0 wrap-anywhere'>
                        {profile.group}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <Skeleton className='row-span-2 size-12 sm:size-16' />
            <Skeleton className='h-7 w-44 max-w-full sm:h-8' />
            <Skeleton className='my-2 h-5 w-40 max-w-full sm:my-1 sm:w-96' />
            <Skeleton className='col-span-full mt-2 h-4 w-3/4 sm:hidden' />
          </>
        )}
      </CardContent>
      <AccountStats user={profile} embedded />
    </Card>
  )
}
