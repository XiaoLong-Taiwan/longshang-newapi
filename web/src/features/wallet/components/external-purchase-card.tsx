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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatQuota } from '@/lib/format'

import type { TopupInfo } from '../types'

export function ExternalPurchaseCard(props: { info: TopupInfo | null }) {
  const { t } = useTranslation()
  const platforms =
    props.info?.external_purchase_platforms?.filter(
      (platform) => platform.enabled
    ) ?? []
  const rewards = props.info?.social_binding_rewards ?? []
  if (platforms.length === 0 && rewards.length === 0) return null
  return (
    <div className='grid gap-4'>
      {platforms.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('Third-party purchase platforms')}</CardTitle>
          </CardHeader>
          <CardContent className='grid gap-3 sm:grid-cols-2'>
            {platforms.map((platform) => (
              <div
                key={platform.id}
                className='flex min-w-0 flex-wrap items-center gap-3 rounded-md border p-4'
              >
                {platform.logo && (
                  <img
                    src={platform.logo}
                    alt=''
                    className='size-10 rounded-md object-contain'
                    loading='lazy'
                    referrerPolicy='no-referrer'
                    onError={(event) => {
                      event.currentTarget.hidden = true
                    }}
                  />
                )}
                <div className='min-w-0 flex-1'>
                  <p className='font-medium break-words'>{platform.name}</p>
                  {platform.fee && (
                    <p className='text-muted-foreground text-sm break-words'>
                      {t('Handling fee')} {platform.fee}
                    </p>
                  )}
                </div>
                <Button
                  variant='outline'
                  render={
                    <a
                      href={platform.url}
                      target='_blank'
                      rel='noopener noreferrer'
                    />
                  }
                >
                  {t('Purchase')}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {rewards.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('Social binding rewards')}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3'>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Bind social accounts in Security to earn rewards. Each platform can be rewarded once.'
              )}
            </p>
            <div className='grid gap-2 sm:grid-cols-2'>
              {rewards.map((reward) => (
                <div
                  key={reward.provider}
                  className='flex justify-between gap-3 rounded-md border p-3'
                >
                  <span>{reward.provider}</span>
                  <span>
                    {formatQuota(reward.quota)} ·{' '}
                    {reward.claimed ? t('Claimed') : t('Available')}
                  </span>
                </div>
              ))}
            </div>
            <Button variant='outline' render={<Link to='/security' />}>
              {t('Manage Bindings')}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
