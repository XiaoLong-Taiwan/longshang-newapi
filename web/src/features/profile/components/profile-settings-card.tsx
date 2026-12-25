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
import { Settings } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import {
  getSetupGuideNeverShow,
  saveSetupGuideExpanded,
  setSetupGuideNeverShow,
} from '@/features/dashboard/lib/setup-guide-preferences'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'

import type { UserProfile } from '../types'
import { NotificationTab } from './tabs/notification-tab'

// ============================================================================
// Profile Settings Card Component
// ============================================================================

interface ProfileSettingsCardProps {
  profile: UserProfile | null
  loading: boolean
  onProfileUpdate: () => void
  quotaRemindEnabled: boolean
  quotaRemindThreshold: number
}

export function ProfileSettingsCard({
  profile,
  loading,
  onProfileUpdate,
  quotaRemindEnabled,
  quotaRemindThreshold,
}: ProfileSettingsCardProps) {
  const { t } = useTranslation()
  const [setupGuideVisible, setSetupGuideVisible] = useState(
    () => !getSetupGuideNeverShow(profile?.id)
  )

  useEffect(() => {
    if (!profile?.id) return
    // eslint-disable-next-line react/set-state-in-effect
    setSetupGuideVisible(!getSetupGuideNeverShow(profile.id))
  }, [profile?.id])

  if (loading) {
    return (
      <Card data-card-hover='false' className='gap-0 overflow-hidden py-0'>
        <CardHeader className='border-b p-5 !pb-5 sm:p-6 sm:!pb-6'>
          <Skeleton className='h-6 w-32' />
          <Skeleton className='mt-2 h-4 w-48' />
        </CardHeader>
        <CardContent className='space-y-4 p-5 sm:p-6'>
          {['notifications', 'threshold'].map((key) => (
            <Skeleton key={key} className='h-20 w-full' />
          ))}
        </CardContent>
      </Card>
    )
  }

  return (
    <TitledCard
      title={t('Settings')}
      description={t('Settings & Preferences')}
      icon={<Settings className='h-4 w-4' />}
      iconTone='info'
      disableHoverEffect
      headerClassName='p-5 !pb-5 sm:p-6 sm:!pb-6'
      contentClassName='p-5 sm:p-6'
    >
      <div className='mb-4'>
        <SettingsSwitchField
          controlId='profile-setup-guide-visible'
          checked={setupGuideVisible}
          onCheckedChange={(checked) => {
            setSetupGuideVisible(checked)
            setSetupGuideNeverShow(profile?.id, !checked)
            if (checked) {
              saveSetupGuideExpanded(true, profile?.id)
            }
          }}
          label={t('Show setup guide')}
          description={t(
            'Control whether the setup guide is shown on your dashboard.'
          )}
        />
      </div>
      <NotificationTab
        profile={profile}
        onUpdate={onProfileUpdate}
        quotaRemindEnabled={quotaRemindEnabled}
        quotaRemindThreshold={quotaRemindThreshold}
      />
    </TitledCard>
  )
}
