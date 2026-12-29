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
import { ArrowRight, Check } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

// Decorative shapes only. The public home page never requests account metrics.
const bars = [
  18, 28, 34, 32, 45, 62, 77, 71, 57, 52, 63, 39, 25, 29, 44, 53, 49, 42, 68,
  92, 110, 104, 85, 80, 89, 72, 47, 33, 38, 43, 36, 26,
].map((height, index) => ({ height, x: 62 + index * 15 }))

function UsageIllustration(props: { overview: boolean }) {
  const id = useId()
  return (
    <Card
      aria-hidden
      className='text-primary ring-primary/20 from-primary/[0.02] to-primary/15 group-hover:ring-primary/45 group-focus-visible:ring-primary/45 aspect-[5/2] w-full bg-linear-to-br py-0 shadow-none transition-shadow @2xl/usage:aspect-[25/9]'
    >
      <svg
        className='size-full'
        viewBox='0 0 600 216'
        preserveAspectRatio='xMidYMid slice'
        fill='none'
        focusable='false'
      >
        <defs>
          <pattern id={id} width='30' height='30' patternUnits='userSpaceOnUse'>
            <path d='M30 0H0V30' stroke='currentColor' strokeOpacity='.22' />
          </pattern>
          <linearGradient id={`${id}-fill`} x2='0' y2='1'>
            <stop stopColor='currentColor' />
            <stop offset='1' stopColor='currentColor' stopOpacity='.28' />
          </linearGradient>
          <radialGradient id={`${id}-light`}>
            <stop stopColor='currentColor' stopOpacity='.16' />
            <stop offset='1' stopColor='currentColor' stopOpacity='0' />
          </radialGradient>
        </defs>
        <rect width='600' height='216' fill={`url(#${id})`} />
        <ellipse
          cx={props.overview ? 350 : 300}
          cy={props.overview ? 184 : 108}
          rx='245'
          ry='138'
          fill={`url(#${id}-light)`}
        />
        {props.overview ? (
          <g
            fill={`url(#${id}-fill)`}
            className='origin-bottom [transform-box:fill-box] motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-y-110 motion-safe:group-focus-visible:scale-y-110'
          >
            <path d='M52 186H548' stroke='currentColor' strokeOpacity='.32' />
            {bars.map(({ height, x }) => (
              <rect
                key={x}
                x={x}
                y={186 - height}
                width='11'
                height={height}
                rx='2.5'
              />
            ))}
          </g>
        ) : (
          <g stroke='currentColor' strokeLinecap='round'>
            <path
              d='M0 48H115C170 48 189 108 215 108H385C411 108 430 48 485 48H600
                 M0 88H115C173 88 189 108 215 108M385 108C411 108 427 88 485 88H600
                 M0 128H115C173 128 189 108 215 108M385 108C411 108 427 128 485 128H600
                 M0 168H115C170 168 189 108 215 108M385 108C411 108 430 168 485 168H600'
              strokeOpacity='.36'
              strokeWidth='1.2'
            />
            <path
              d='M0 128H115C173 128 189 108 215 108H385C411 108 430 48 485 48H600'
              strokeWidth='2.5'
              strokeDasharray='78 92 64 178 82 200'
              strokeDashoffset='-65'
              className='motion-safe:transition-[stroke-dashoffset] motion-safe:duration-500 motion-safe:group-hover:[stroke-dashoffset:-108] motion-safe:group-focus-visible:[stroke-dashoffset:-108]'
            />
            <rect
              x='265'
              y='73'
              width='70'
              height='70'
              rx='8'
              className='fill-card'
              strokeOpacity='.35'
            />
            <Check x='284' y='92' width='32' height='32' />
          </g>
        )}
      </svg>
    </Card>
  )
}

export function Usage(props: {
  overview: boolean
  logs: boolean
  language?: string
}) {
  const { t } = useTranslation(undefined, { lng: props.language || undefined })
  const id = useId()
  const cards = (
    [
      {
        enabled: props.overview,
        title: t('Usage overview'),
        description: t(
          'Compare request counts, token usage and costs by model and time range.'
        ),
        to: '/dashboard/$section',
        section: 'models',
      },
      {
        enabled: props.logs,
        title: t('Usage Logs'),
        description: t(
          'Look up a request by ID to check its response time and cost.'
        ),
        to: '/usage-logs/$section',
        section: 'common',
      },
    ] as const
  ).filter((card) => card.enabled)
  if (!cards.length) return null
  const single = cards.length === 1

  return (
    <section
      aria-labelledby={id}
      className='@container/usage min-w-0 py-8 max-lg:px-3 sm:py-10'
    >
      <h2
        id={id}
        className='mb-5 text-2xl font-semibold tracking-tight text-balance wrap-anywhere @2xl/usage:mb-7 @2xl/usage:text-3xl'
      >
        {t('Manage every API call')}
      </h2>
      <div
        className={cn(
          'grid grid-cols-1 gap-x-6 gap-y-8',
          !single && '@2xl/usage:grid-cols-2'
        )}
      >
        {cards.map((card) => (
          <Link
            key={card.to}
            to={card.to}
            params={{ section: card.section }}
            preload={false}
            aria-label={card.title}
            aria-describedby={`${id}-${card.section}`}
            className={cn(
              'group grid min-w-0 content-start gap-4 rounded-md outline-offset-4 @2xl/usage:gap-5',
              single &&
                '@2xl/usage:grid-cols-2 @2xl/usage:items-center @2xl/usage:gap-8'
            )}
          >
            <UsageIllustration overview={card.section === 'models'} />
            <div className='flex min-w-0 items-center justify-between gap-4'>
              <div className='min-w-0 space-y-1 wrap-anywhere'>
                <h3 className='group-hover:text-primary group-focus-visible:text-primary text-lg font-semibold tracking-tight transition-colors @2xl/usage:text-xl'>
                  {card.title}
                </h3>
                <p
                  id={`${id}-${card.section}`}
                  className='text-muted-foreground text-sm leading-6 text-pretty'
                >
                  {card.description}
                </p>
              </div>
              <span
                aria-hidden
                className='border-primary/25 text-primary group-hover:bg-primary group-hover:text-primary-foreground group-focus-visible:bg-primary group-focus-visible:text-primary-foreground grid size-10 shrink-0 place-items-center rounded-md border transition-colors'
              >
                <ArrowRight className='size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5' />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}
