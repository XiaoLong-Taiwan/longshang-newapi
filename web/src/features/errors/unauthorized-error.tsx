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
import { Link, useLocation } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { sanitizeAuthRedirect } from '@/features/auth/lib/auth-redirect'

// Error URLs can contain stale or sensitive parameters. Keep only known
// console entry points with no query, fragment, or dynamic path.
const safeDestinations = new Set([
  '/dashboard',
  '/dashboard/overview',
  '/profile',
  '/security',
  '/keys',
  '/wallet',
  '/usage-logs/common',
])

export function UnauthorisedError() {
  const { t } = useTranslation()
  const raw = useLocation({ select: (location) => location.search.redirect })
  const target = sanitizeAuthRedirect(raw, window.location.origin)
  const redirect = target && safeDestinations.has(target) ? target : undefined
  return (
    <div className='error-page'>
      <div className='error-page-content'>
        <h1 className='error-page-code'>401</h1>
        <span className='text-xl font-semibold tracking-tight'>
          {t('Unauthorized Access')}
        </span>
        <p className='text-muted-foreground text-center'>
          {t('Please log in with the appropriate credentials')} <br />{' '}
          {t('to access this resource.')}
        </p>
        <div className='mt-3 flex flex-wrap justify-center gap-3'>
          <Button
            nativeButton={false}
            role='link'
            render={
              <Link to='/sign-in' search={redirect ? { redirect } : {}} />
            }
          >
            {t('Sign in')}
          </Button>
          <Button
            nativeButton={false}
            role='link'
            variant='outline'
            render={<Link to='/' />}
          >
            {t('Back to Home')}
          </Button>
        </div>
      </div>
    </div>
  )
}
