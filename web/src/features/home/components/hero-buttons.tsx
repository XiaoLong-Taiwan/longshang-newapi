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
import { ArrowRight, BookOpen, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import type { HomeAccess } from '../lib/home-access'
import { isCommunityUrl, type HomeLayout } from '../lib/home-layout'

export function HeroButtons(props: { access: HomeAccess; layout: HomeLayout }) {
  const { t } = useTranslation()
  const { buttons, communityUrl } = props.layout
  const actions = {
    '/dashboard': { ...buttons.dashboard, fallback: t('Go to Dashboard') },
    '/sign-up': { ...buttons.register, fallback: t('Get Started') },
    '/sign-in': { ...buttons.signin, fallback: t('Sign in') },
  }
  const primary = props.access.primary
  const action = primary && actions[primary]
  const pricing = props.access.pricing && buttons.pricing.enabled
  const docs = buttons.docs.enabled && props.access.docs
  const community = buttons.community.enabled && isCommunityUrl(communityUrl)
  if (!action?.enabled && !pricing && !docs && !community) return null

  const secondaryClass =
    'bg-card max-w-full min-h-12 rounded-md px-4 py-2 whitespace-normal [overflow-wrap:anywhere] sm:px-6'

  return (
    <div className='mt-6 flex flex-wrap items-center justify-center gap-2 sm:gap-3 @3xl/hero:mt-8 @3xl/hero:justify-start @4xl/cta:mt-0 @4xl/cta:min-w-0 @4xl/cta:justify-end'>
      {primary && action?.enabled && (
        <Button
          className='shadow-primary/15 h-auto min-h-12 max-w-full rounded-md px-4 py-2 [overflow-wrap:anywhere] whitespace-normal shadow-md sm:px-6'
          render={<Link to={primary} />}
        >
          {action.label.trim() || action.fallback}
          <ArrowRight aria-hidden className='size-4' />
        </Button>
      )}
      {pricing && (
        <Button
          variant='outline'
          className={cn(
            secondaryClass,
            buttons.pricing.label.trim() ? 'h-auto' : 'h-12'
          )}
          render={<Link to='/pricing' />}
        >
          {buttons.pricing.label.trim() || t('View Pricing')}
        </Button>
      )}
      {docs && (
        <Button
          variant='outline'
          className={cn(
            secondaryClass,
            buttons.docs.label.trim() ? 'h-auto' : 'h-12'
          )}
          render={<a href={docs} target='_blank' rel='noopener noreferrer' />}
        >
          <BookOpen aria-hidden className='size-4' />
          {buttons.docs.label.trim() || t('Docs')}
        </Button>
      )}
      {community && (
        <Button
          variant='outline'
          className={cn(
            secondaryClass,
            buttons.community.label.trim() ? 'h-auto' : 'h-12'
          )}
          render={
            <a href={communityUrl} target='_blank' rel='noopener noreferrer' />
          }
        >
          <Users aria-hidden className='size-4' />
          {buttons.community.label.trim() || t('Community')}
        </Button>
      )}
    </div>
  )
}
