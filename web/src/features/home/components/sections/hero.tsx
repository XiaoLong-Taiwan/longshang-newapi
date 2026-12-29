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
import { ChevronsDown } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Section } from '@/components/layout/components/section'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

import type { HomeAccess } from '../../lib/home-access'
import type { HomeLayout } from '../../lib/home-layout'
import { HeroButtons } from '../hero-buttons'

function TypewriterTitle(props: { title: string; accent: string }) {
  const text = props.title + props.accent
  const [end, setEnd] = useState(0)

  useEffect(() => {
    const characters =
      typeof Intl.Segmenter === 'function'
        ? Array.from(
            new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
              text
            ),
            (part) => part.segment
          )
        : [...text]
    // Keep even unusually long custom titles under two seconds.
    const batch = Math.ceil(characters.length / 100)
    const ticks = Math.ceil(characters.length / batch)
    let index = 0
    let offset = 0
    const timer = window.setInterval(
      () => {
        const next = Math.min(index + batch, characters.length)
        while (index < next) offset += characters[index++].length
        setEnd(offset)
        if (index === characters.length) window.clearInterval(timer)
      },
      Math.min(90, Math.floor(1900 / ticks))
    )
    return () => window.clearInterval(timer)
  }, [text])

  const cursor = (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute origin-bottom-left scale-75 font-mono font-medium select-none',
        end === text.length && 'terminal-demo-blink'
      )}
    >
      _
    </span>
  )
  const onFirstLine = end <= props.title.length
  const accentEnd = Math.max(0, end - props.title.length)

  // Keep untyped text in flow so centered titles wrap identically on every tick.
  return (
    <>
      <span aria-hidden className='block'>
        {props.title.slice(0, end)}
        {onFirstLine && cursor}
        {end < props.title.length && (
          <span className='invisible'>{props.title.slice(end)}</span>
        )}
      </span>
      {props.accent && (
        <span aria-hidden className='text-primary block'>
          {props.accent.slice(0, accentEnd)}
          {!onFirstLine && cursor}
          {accentEnd < props.accent.length && (
            <span className='invisible'>{props.accent.slice(accentEnd)}</span>
          )}
        </span>
      )}
    </>
  )
}

export function Hero(props: {
  access: HomeAccess
  layout: HomeLayout
  language?: string
  preview?: boolean
  fullScreen?: boolean
  detailsId?: string
}) {
  const { t } = useTranslation(undefined, { lng: props.language || undefined })
  const headingId = useId()
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const customTitle = props.layout.title.trim()
  const title = customTitle || t('One API gateway')
  const accent = customTitle ? '' : t('for your AI models')
  const heading = accent ? `${title} ${accent}` : title

  const intro = (
    <>
      <h1
        id={headingId}
        aria-label={heading}
        className={cn(
          'font-public-sans relative font-bold tracking-tight text-balance [overflow-wrap:anywhere] in-data-[theme-font=serif]:font-serif',
          props.fullScreen
            ? 'text-[clamp(2rem,min(9.2cqw,8dvh),4rem)] leading-[1.22] @3xl/hero:text-[clamp(2.25rem,min(4.8cqw,9dvh),5rem)]'
            : 'text-[clamp(1.8rem,8.5cqw,3rem)] leading-[1.25] @3xl/hero:text-[clamp(2.25rem,4.85cqw,4.5rem)]'
        )}
      >
        {reduced || props.preview ? (
          <>
            {title}
            {accent && <span className='text-primary block'>{accent}</span>}
          </>
        ) : (
          <TypewriterTitle key={heading} title={title} accent={accent} />
        )}
      </h1>
      <p
        className={cn(
          'mx-auto leading-relaxed [overflow-wrap:anywhere] whitespace-pre-line @3xl/hero:mx-0',
          props.fullScreen
            ? 'text-foreground/80 mt-5 max-w-xl text-base text-balance break-keep @3xl/hero:mt-6 @3xl/hero:text-lg @6xl/hero:text-xl'
            : 'text-muted-foreground mt-2 max-w-lg text-sm text-pretty @md/hero:mt-4 @md/hero:text-base @5xl/hero:text-lg'
        )}
      >
        {props.layout.description.trim() ||
          t(
            'Connect to AI models, compare prices and track usage with one API.'
          )}
      </p>
      <HeroButtons
        access={props.access}
        layout={props.layout}
        language={props.language}
      />
    </>
  )

  if (props.fullScreen) {
    return (
      <Section
        aria-labelledby={headingId}
        className='@container/hero relative isolate flex min-h-dvh w-full flex-col overflow-clip p-0 sm:py-0 md:py-0'
      >
        <div
          aria-hidden
          className='home-landscape home-hero-landscape landing-animate-fade-in pointer-events-none absolute inset-0 -z-10 max-h-dvh bg-cover bg-no-repeat'
        />
        <div className='home-hero-content public-page-frame flex flex-auto flex-col justify-center pt-[max(calc(var(--public-header-height)+1.5rem),42dvh)] pb-6 @3xl/hero:pt-[calc(var(--public-header-height)+1.5rem)]'>
          <div className='home-hero-copy min-w-0 px-5 text-center @3xl/hero:w-[56%] @3xl/hero:pr-0 @3xl/hero:pl-[clamp(2rem,4.5cqw,6rem)] @3xl/hero:text-left'>
            {intro}
          </div>
        </div>
        {props.detailsId && (
          <Button
            variant='link'
            className='home-scroll-hint text-foreground/85 hover:text-primary focus-visible:text-primary mb-[max(1rem,env(safe-area-inset-bottom))] h-auto min-h-11 max-w-[calc(100%-2rem)] flex-col gap-0.5 self-center border-0 bg-transparent px-3 py-1 tracking-wider whitespace-normal hover:no-underline'
            render={<a href={`#${props.detailsId}`} />}
          >
            {t('Scroll down')}
            <ChevronsDown
              className='text-primary size-5 motion-safe:animate-[home-scroll-float_1.8s_ease-in-out_infinite]'
              aria-hidden
            />
          </Button>
        )}
      </Section>
    )
  }

  return (
    <div className='pb-2'>
      <Card
        role='region'
        aria-labelledby={headingId}
        className='@container/hero relative isolate gap-0 py-0'
      >
        <div className='relative z-10 min-w-0 px-4 pt-5 pb-1 text-center @md/hero:px-6 @md/hero:pt-8 @3xl/hero:w-[56%] @3xl/hero:max-w-[60rem] @3xl/hero:py-[clamp(2.5rem,5cqw,5rem)] @3xl/hero:pr-0 @3xl/hero:pl-[clamp(2rem,5cqw,7rem)] @3xl/hero:text-left'>
          {intro}
        </div>
        <div
          aria-hidden
          className='home-landscape pointer-events-none h-[clamp(5.5rem,29cqw,13rem)] mask-t-from-80% bg-cover bg-position-[72%_32%] @3xl/hero:absolute @3xl/hero:inset-y-0 @3xl/hero:right-0 @3xl/hero:h-auto @3xl/hero:max-h-none @3xl/hero:w-full @3xl/hero:max-w-[112rem] @3xl/hero:mask-t-from-100% @3xl/hero:mask-l-from-45% @3xl/hero:mask-l-to-76% [@media(max-height:620px)]:max-h-16'
        />
      </Card>
    </div>
  )
}
