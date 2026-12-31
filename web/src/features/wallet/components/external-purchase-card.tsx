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
import { useQueryClient } from '@tanstack/react-query'
import { Gift, ExternalLink } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { PlatformLogo } from '@/components/platform-logo'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { SecureVerificationDialog } from '@/features/auth/secure-verification'
import type { SystemStatus } from '@/features/auth/types'
import { WeChatBindDialog } from '@/features/security/components/dialogs/wechat-bind-dialog'
import { useAccountSecurity } from '@/features/security/hooks/use-account-security'
import {
  useAccountBindingSuccess,
  useOAuthBinding,
} from '@/features/security/hooks/use-oauth-binding'
import { useStatus } from '@/hooks/use-status'
import { formatQuota } from '@/lib/format'
import { readGuidePreference, writeGuidePreference } from '@/lib/guide-storage'
import { useAuthStore } from '@/stores/auth-store'

import { topupInfoOptions } from '../api'
import { platformRewardGuideKey } from '../constants'
import type { TopupInfo } from '../types'

type PlatformReward = NonNullable<TopupInfo['social_binding_rewards']>[number]

function PlatformRow(props: {
  name: string
  logo?: string
  detail?: ReactNode
  action?: ReactNode
}) {
  return (
    <li className='@container/platform flex min-w-0 flex-wrap items-center gap-3 rounded-md border p-3'>
      <PlatformLogo src={props.logo} />
      <div className='min-w-0 flex-[1_1_7rem]'>
        <p className='font-medium [overflow-wrap:anywhere]'>{props.name}</p>
        {props.detail && (
          <p className='text-muted-foreground text-sm [overflow-wrap:anywhere] tabular-nums'>
            {props.detail}
          </p>
        )}
      </div>
      {props.action}
    </li>
  )
}

const bindingFlags: Partial<Record<string, keyof SystemStatus>> = {
  discord: 'discord_oauth',
  github: 'github_oauth',
  google: 'google_oauth',
  linuxdo: 'linuxdo_oauth',
  oidc: 'oidc_enabled',
  telegram: 'telegram_oauth',
  wechat: 'wechat_login',
}

function RewardList(props: { rewards: PlatformReward[]; guide?: boolean }) {
  const security = useAccountSecurity()
  return (
    <SessionRewardList
      key={security.sessionKey}
      {...props}
      security={security}
    />
  )
}

function SessionRewardList(props: {
  rewards: PlatformReward[]
  guide?: boolean
  security: ReturnType<typeof useAccountSecurity>
}) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const queryClient = useQueryClient()
  const { status } = useStatus()
  const [wechatOpen, setWeChatOpen] = useState(false)
  const bindingSucceeded = useAccountBindingSuccess(userId, () => {
    void queryClient.invalidateQueries({
      queryKey: topupInfoOptions(userId).queryKey,
      exact: true,
    })
  })
  const binding = useOAuthBinding({
    security: props.security,
    status,
    onSuccess: bindingSucceeded,
  })

  return (
    <>
      <ul
        className={
          props.guide
            ? 'grid min-w-0 gap-2 text-sm'
            : 'grid min-w-0 gap-3 sm:grid-cols-2'
        }
      >
        {props.rewards.map((reward) => {
          const amount = formatQuota(reward.quota)
          const flag = bindingFlags[reward.provider]
          const provider = flag
            ? status?.[flag] === true && reward.provider
            : status?.custom_oauth_providers?.find(
                (candidate) => reward.provider === `custom:${candidate.id}`
              )?.slug
          const label = reward.claimed ? t('Claimed') : t('Available')
          return (
            <PlatformRow
              key={reward.provider}
              name={reward.name || t('Platform reward')}
              logo={reward.logo}
              detail={props.guide ? amount : `${amount} · ${label}`}
              action={
                !reward.claimed && (
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={!provider || binding.pending || wechatOpen}
                    onClick={() => {
                      if (!provider) return
                      if (reward.provider === 'wechat') {
                        setWeChatOpen(true)
                      } else {
                        void binding.startOAuthBinding(provider)
                      }
                    }}
                  >
                    {t('Bind')}
                  </Button>
                )
              }
            />
          )
        })}
      </ul>
      {props.security.showVerification && (
        <SecureVerificationDialog {...props.security.verificationDialogProps} />
      )}
      <ConfirmDialog {...binding.confirmationProps} />
      {wechatOpen && (
        <WeChatBindDialog
          open
          qrCodeUrl={
            typeof status?.wechat_qrcode === 'string'
              ? status.wechat_qrcode
              : ''
          }
          onOpenChange={setWeChatOpen}
          onSuccess={bindingSucceeded}
        />
      )}
    </>
  )
}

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
          <CardContent>
            <ul className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-3'>
              {platforms.map((platform) => (
                <PlatformRow
                  key={platform.id}
                  name={platform.name}
                  logo={platform.logo}
                  detail={
                    platform.fee && `${t('Handling fee')} ${platform.fee}`
                  }
                  action={
                    <Button
                      variant='outline'
                      size='lg'
                      aria-label={`${t('Purchase')} · ${platform.name} · ${t('Open in new tab')}`}
                      className='h-auto min-h-10 w-full max-w-full px-4 py-2 wrap-anywhere whitespace-normal @xs/platform:w-auto'
                      render={
                        <a
                          href={platform.url}
                          target='_blank'
                          rel='noopener noreferrer'
                        />
                      }
                    >
                      {t('Purchase')} <ExternalLink aria-hidden='true' />
                    </Button>
                  }
                />
              ))}
            </ul>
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
                'Bind a social account to earn a reward. Each platform can be rewarded once.'
              )}
            </p>
            <RewardList rewards={rewards} />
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
  const availableRewards = rewards.filter((reward) => !reward.claimed)
  const hasAvailableReward = availableRewards.length > 0
  const key = platformRewardGuideKey(props.userId)
  const [openFor, setOpenFor] = useState<number | null>(null)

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
    if (readGuidePreference(key)) {
      return
    }
    writeGuidePreference(key, 'shown')
    // eslint-disable-next-line react/set-state-in-effect
    setOpenFor(props.userId)
  }, [hasAvailableReward, key, props.createdAt, props.userId])

  return (
    <Dialog
      open={openFor === props.userId && hasAvailableReward}
      onOpenChange={(open) => setOpenFor(open ? props.userId : null)}
      title={t('Get your new-user trial credit')}
      description={t(
        'Bind a supported social account to claim its platform reward. Different platform rewards accumulate.'
      )}
      contentClassName='sm:max-w-md'
      contentHeight='auto'
    >
      <RewardList rewards={availableRewards} guide />
    </Dialog>
  )
}
