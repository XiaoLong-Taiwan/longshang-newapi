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
import { Settings, Zap, BarChart3 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AnimateInView } from '@/components/animate-in-view'

export function HowItWorks(props: { children?: ReactNode }) {
  const { t } = useTranslation()

  const steps = [
    {
      num: '1',
      title: t('Configure'),
      desc: t(
        'Add your API keys, set up channels and configure access permissions'
      ),
      icon: <Settings className='size-6' strokeWidth={1.5} />,
    },
    {
      num: '2',
      title: t('Connect'),
      desc: t(
        'Connect through OpenAI, Claude, Gemini, and other compatible API routes'
      ),
      icon: <Zap className='size-6' strokeWidth={1.5} />,
    },
    {
      num: '3',
      title: t('Monitor'),
      desc: t('Track usage, costs and performance with real-time analytics'),
      icon: <BarChart3 className='size-6' strokeWidth={1.5} />,
    },
  ]

  if (props.children) {
    return (
      <section className='@container/guide py-8 sm:py-10'>
        <div className='grid grid-cols-1 items-center gap-7 @4xl/guide:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @4xl/guide:gap-12'>
          <div className='min-w-0 max-lg:px-3'>
            <h2 className='text-2xl font-semibold tracking-tight sm:text-3xl'>
              {t('Three steps to get started')}
            </h2>
            <ol className='mt-6 space-y-5'>
              {steps.map((step) => (
                <li key={step.num} className='flex items-start gap-3'>
                  <span
                    aria-hidden
                    className='bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-md font-mono text-sm font-semibold'
                  >
                    0{step.num}
                  </span>
                  <div>
                    <h3 className='font-semibold'>{step.title}</h3>
                    <p className='text-muted-foreground mt-1 text-sm leading-relaxed'>
                      {step.desc}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          {props.children}
        </div>
      </section>
    )
  }

  return (
    <section className='@container/steps py-8 sm:py-10'>
      <AnimateInView className='mx-auto mb-10 max-w-xl text-center max-lg:px-3'>
        <p className='text-muted-foreground mb-3 text-xs font-medium tracking-widest uppercase'>
          {t('How It Works')}
        </p>
        <h2 className='text-2xl font-bold tracking-tight md:text-3xl'>
          {t('Three steps to get started')}
        </h2>
      </AnimateInView>

      <div className='grid gap-4 @3xl/steps:grid-cols-3'>
        {steps.map((step, i) => (
          <AnimateInView
            key={step.num}
            delay={i * 150}
            animation='fade-up'
            className='border-border/70 bg-card relative flex flex-col items-center rounded-md border p-7 text-center'
          >
            <div className='relative mb-6'>
              <div className='text-muted-foreground border-border/50 bg-muted/30 flex size-16 items-center justify-center rounded-md border transition-colors'>
                {step.icon}
              </div>
              <div className='bg-primary text-primary-foreground absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-md text-xs font-bold'>
                {step.num}
              </div>
            </div>
            <h3 className='mb-2 text-base font-semibold'>{step.title}</h3>
            <p className='text-muted-foreground max-w-[240px] text-sm leading-relaxed'>
              {step.desc}
            </p>
          </AnimateInView>
        ))}
      </div>
    </section>
  )
}
