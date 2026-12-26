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
import { Code2, Gauge, Users, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { AnimateInView } from '@/components/animate-in-view'

export function Features() {
  const { t } = useTranslation()
  const capabilities = [
    {
      icon: Gauge,
      title: t('High Performance'),
      description: t(
        'Support for high concurrency with automatic load balancing'
      ),
    },
    {
      icon: Wallet,
      title: t('Transparent Billing'),
      description: t('Pay-as-you-go with real-time usage monitoring'),
    },
    {
      icon: Users,
      title: t('Team Collaboration'),
      description: t(
        'Multi-user management with flexible permission allocation'
      ),
    },
    {
      icon: Code2,
      title: t('Developer Friendly'),
      description: t(
        'Compatible API routes for common AI application workflows'
      ),
    },
  ]
  return (
    <section className='px-4 py-8 text-center sm:px-6 sm:py-12'>
      <div className='mx-auto max-w-6xl text-center'>
        <AnimateInView className='mb-10 flex flex-col items-center gap-6 text-center'>
          <div className='text-center'>
            <p className='text-primary mb-3 text-sm font-medium'>
              {t('Core Features')}
            </p>
            <h2 className='text-3xl leading-tight font-semibold tracking-tight sm:text-4xl'>
              {t('Built for developers,')}
              <br />
              {t('designed for scale')}
            </h2>
          </div>
        </AnimateInView>
        <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
          {capabilities.map((capability) => (
            <div
              key={capability.title}
              className='bg-card rounded-md border p-5 text-center'
            >
              <span className='bg-primary/10 text-primary mx-auto mb-4 flex size-10 items-center justify-center rounded-md'>
                <capability.icon aria-hidden className='size-5' />
              </span>
              <h3 className='mb-2 text-sm font-semibold'>{capability.title}</h3>
              <p className='text-muted-foreground text-sm leading-6'>
                {capability.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
