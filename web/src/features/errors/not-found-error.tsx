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
import { Link, useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

export function NotFoundError() {
  const { t } = useTranslation()
  const { history } = useRouter()
  return (
    <div className='error-page'>
      <div className='error-page-content'>
        <h1 className='error-page-code'>404</h1>
        <span className='text-xl font-semibold tracking-tight'>
          {t('Oops! Page Not Found!')}
        </span>
        <p className='text-muted-foreground text-center'>
          {t("It seems like the page you're looking for")} <br />
          {t('does not exist or might have been removed.')}
        </p>
        <div className='mt-3 flex flex-wrap justify-center gap-3'>
          {history.canGoBack() && (
            <Button variant='outline' onClick={() => history.back()}>
              {t('Go Back')}
            </Button>
          )}
          <Button nativeButton={false} role='link' render={<Link to='/' />}>
            {t('Back to Home')}
          </Button>
        </div>
      </div>
    </div>
  )
}
