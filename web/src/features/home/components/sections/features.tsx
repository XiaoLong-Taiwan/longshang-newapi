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
import { Code2, Gauge, Globe2, HeartHandshake, ShieldCheck, Users, Wallet, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AnimateInView } from '@/components/animate-in-view'

export function Features() {
  const { t } = useTranslation()
  const features = [
    { icon: Zap, title: t('Lightning Fast'), description: t('Optimized network architecture ensures millisecond response times') },
    { icon: ShieldCheck, title: t('Secure & Reliable'), description: t('Enterprise-grade security with comprehensive permission management') },
    { icon: Globe2, title: t('Global Coverage'), description: t('Multi-region deployment for stable global access') },
    { icon: Code2, title: t('Developer Friendly'), description: t('Compatible API routes for common AI application workflows') },
  ]
  const capabilities = [
    { icon: Gauge, title: t('High Performance'), description: t('Support for high concurrency with automatic load balancing') },
    { icon: Wallet, title: t('Transparent Billing'), description: t('Pay-as-you-go with real-time usage monitoring') },
    { icon: Users, title: t('Team Collaboration'), description: t('Multi-user management with flexible permission allocation') },
    { icon: HeartHandshake, title: t('Open Source'), description: t('Community driven, self-hosted, and extensible') },
  ]
  return (
    <section className='relative z-10 px-4 py-16 sm:px-6 md:py-24'>
      <div className='mx-auto max-w-6xl'>
        <AnimateInView className='mb-10 flex flex-col justify-between gap-6 md:flex-row md:items-end'>
          <div>
            <p className='text-primary mb-3 text-sm font-medium'>{t('Core Features')}</p>
            <h2 className='text-3xl leading-tight font-semibold tracking-tight sm:text-4xl'>{t('Built for developers,')}<br />{t('designed for scale')}</h2>
          </div>
          <div className='text-muted-foreground max-w-sm text-sm leading-7'>{t('Multi-protocol Compatible')}<div className='mt-3 flex flex-wrap gap-2'>{['OpenAI', 'Claude', 'Gemini', 'DeepSeek'].map((name) => <span key={name} className='border-border/70 bg-card rounded-[18px] border px-3 py-1 text-xs'>{name}</span>)}</div></div>
        </AnimateInView>
        <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
          {features.map((feature, index) => (
            <AnimateInView key={feature.title} delay={index * 70} className='border-border/70 bg-card rounded-[18px] border p-6 transition-colors hover:border-primary/40'>
              <div className='bg-primary/10 text-primary mb-7 flex size-12 items-center justify-center rounded-[18px]'><feature.icon aria-hidden='true' className='size-5' /></div>
              <h3 className='mb-3 text-base font-semibold'>{feature.title}</h3>
              <p className='text-muted-foreground text-sm leading-7'>{feature.description}</p>
            </AnimateInView>
          ))}
        </div>
        <div className='border-border/70 mt-10 grid gap-7 border-t pt-8 sm:grid-cols-2 lg:grid-cols-4'>
          {capabilities.map((capability) => <div key={capability.title}><capability.icon aria-hidden='true' className='text-muted-foreground mb-3 size-5' /><h3 className='mb-2 text-sm font-semibold'>{capability.title}</h3><p className='text-muted-foreground text-sm leading-6'>{capability.description}</p></div>)}
        </div>
      </div>
    </section>
  )
}
