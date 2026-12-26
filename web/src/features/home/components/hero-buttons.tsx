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
import { ArrowRight, BookOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

import type { HomeAccess } from '../lib/home-access'

export function HeroButtons(props: { access: HomeAccess }) {
  const { t } = useTranslation()
  const { primary, pricing, docs } = props.access
  const primaryLabels = {
    '/dashboard': t('Go to Dashboard'),
    '/sign-up': t('Get Started'),
    '/sign-in': t('Sign in'),
  }

  if (!primary && !pricing && !docs) return null
  return (
    <div className='mt-6 flex flex-wrap items-center justify-center gap-2 sm:mt-8 sm:gap-3'>
      {primary && (
        <Button
          className='shadow-primary/15 h-12 max-w-full rounded-md px-4 whitespace-normal shadow-md sm:px-6'
          render={<Link to={primary} />}
        >
          {primaryLabels[primary]}
          <ArrowRight aria-hidden className='size-4' />
        </Button>
      )}
      {pricing && (
        <Button
          variant='outline'
          className='bg-card h-12 max-w-full rounded-md px-4 whitespace-normal sm:px-6'
          render={<Link to='/pricing' />}
        >
          {t('View Pricing')}
        </Button>
      )}
      {docs && (
        <Button
          variant='outline'
          className='bg-card h-12 max-w-full rounded-md px-4 whitespace-normal sm:px-6'
          render={<a href={docs} target='_blank' rel='noopener noreferrer' />}
        >
          <BookOpen aria-hidden className='size-4' />
          {t('Docs')}
        </Button>
      )}
    </div>
  )
}
