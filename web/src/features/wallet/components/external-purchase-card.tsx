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
import { Gift } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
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
            <CardTitle className='flex items-center gap-2'>
              <Gift className='size-4' />
              {t('Platform rewards')}
            </CardTitle>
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
                  className='flex min-w-0 items-center gap-3 rounded-md border p-3'
                >
                  {reward.logo ? (
                    <img
                      src={reward.logo}
                      alt=''
                      className='size-8 rounded-md object-contain'
                    />
                  ) : null}
                  <span className='min-w-0 flex-1'>
                    {reward.name || t('Platform reward')}
                  </span>
                  <span className='shrink-0'>
                    {formatQuota(reward.quota)} ·{' '}
                    {reward.claimed ? t('Claimed') : t('Available')}
                  </span>
                </div>
              ))}
            </div>
            <div className='flex justify-end'>
              <Button
                aria-label={t('Manage Bindings')}
                variant='outline'
                render={<Link to='/security' />}
              >
                {t('Go to binding')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

export function PlatformRewardGuide(props: {
  userId: number
  createdAt?: number
  info: TopupInfo | null
}) {
  const { t } = useTranslation()
  const rewards = props.info?.social_binding_rewards ?? []
  const hasAvailableReward = rewards.some((reward) => !reward.claimed)
  const key = `platform-reward-guide:${props.userId}`
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!hasAvailableReward || !props.userId) return
    const createdAt = props.createdAt
    // oxlint-disable-next-line react(purity)
    if (
      createdAt &&
      (Date.now() / 1000 - createdAt < 0 ||
        Date.now() / 1000 - createdAt > 7 * 24 * 60 * 60)
    ) {
      return
    }
    if (window.localStorage.getItem(key)) {
      return
    }
    window.localStorage.setItem(key, 'shown')
    // eslint-disable-next-line react/set-state-in-effect
    setOpen(true)
  }, [hasAvailableReward, key, props.createdAt, props.userId])

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t('Get your new-user trial credit')}
      description={t(
        'Bind a supported social account to claim its platform reward. Different platform rewards accumulate.'
      )}
      contentClassName='sm:max-w-md'
      contentHeight='auto'
    >
      <div className='space-y-3'>
        <div className='space-y-2'>
          {rewards
            .filter((reward) => !reward.claimed)
            .map((reward) => (
              <div
                key={reward.provider}
                className='flex min-w-0 items-center gap-3 rounded-md border p-3 text-sm'
              >
                {reward.logo ? (
                  <img
                    src={reward.logo}
                    alt=''
                    className='size-8 shrink-0 rounded-md object-contain'
                  />
                ) : (
                  <span
                    className='bg-muted size-8 shrink-0 rounded-md'
                    aria-hidden='true'
                  />
                )}
                <span className='min-w-0 flex-1 truncate font-medium'>
                  {reward.name || t('Platform reward')}
                </span>
                <span className='shrink-0 font-semibold tabular-nums'>
                  {formatQuota(reward.quota)}
                </span>
                <Button
                  variant='outline'
                  size='sm'
                  render={<Link to='/security' />}
                >
                  {t('Go to binding')}
                </Button>
              </div>
            ))}
        </div>
      </div>
    </Dialog>
  )
}
