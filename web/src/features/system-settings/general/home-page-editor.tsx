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
import { Reorder } from 'motion/react'
import { lazy, memo, Suspense, useDeferredValue, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AutoGroupOrderItem } from '@/components/auto-group-order-item'
import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormDescription,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  defaultHomeLayout,
  homeButtons,
  isCommunityUrl,
  parseHomePage,
  serializeHomeLayout,
  type HomeLayout,
  type HomePageSource,
  type HomeSection,
} from '@/features/home/lib/home-layout'
import { isHttpUrl, isLikelyHtml } from '@/lib/content-format'

import { SettingsControlGroup } from '../components/settings-form-layout'

const HomePreview = lazy(() =>
  import('@/features/home/components/default-home').then((m) => ({
    default: memo(m.DefaultHome),
  }))
)

export function HomePageField(props: {
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const source = parseHomePage(props.value)
  const unsupported = source.mode === 'unsupported'
  let summary = t('Modular home page')
  if (source.mode === 'custom') summary = t('Custom Home Page')
  if (unsupported) {
    summary = t('This home page layout cannot be edited in this version.')
  }

  return (
    <FormItem>
      <FormLabel>{t('Home Page Content')}</FormLabel>
      <FormControl>
        <Button
          type='button'
          variant='outline'
          className='w-fit max-w-full'
          disabled={unsupported}
          onClick={() => setOpen(true)}
        >
          {t('Edit and preview')}
        </Button>
      </FormControl>
      <FormDescription>{summary}</FormDescription>
      <FormMessage />
      {open && !unsupported && (
        <HomePageEditor
          source={source}
          onClose={() => setOpen(false)}
          onApply={(value) => {
            props.onChange(value)
            setOpen(false)
          }}
        />
      )}
    </FormItem>
  )
}

interface EditorProps {
  source: Exclude<HomePageSource, { mode: 'unsupported' }>
  onClose: () => void
  onApply: (value: string) => void
}

export function HomePageEditor(props: EditorProps) {
  const { t } = useTranslation()
  const id = useId()
  const [mode, setMode] = useState(props.source.mode)
  const [layout, setLayout] = useState(
    props.source.mode === 'layout' ? props.source.layout : defaultHomeLayout
  )
  const [content, setContent] = useState(
    props.source.mode === 'custom' ? props.source.content : ''
  )
  const preview = useDeferredValue(layout)
  const previewContent = useDeferredValue(content)
  const linkInvalid =
    !!layout.communityUrl && !isCommunityUrl(layout.communityUrl)
  const customInvalid = !!content && parseHomePage(content).mode !== 'custom'
  const invalid = mode === 'layout' ? linkInvalid : customInvalid
  const buttonLabels = {
    register: t('Get Started'),
    signin: t('Sign in'),
    dashboard: t('Go to Dashboard'),
    pricing: t('View Pricing'),
    docs: t('Docs'),
    community: t('Community'),
  }
  const sections: Record<HomeSection, string> = {
    hero: t('Main banner'),
    stats: t('Statistics'),
    models: t('Recommended models'),
    examples: t('Code samples'),
    features: t('Core Features'),
    steps: t('How It Works'),
    updates: t('Updates and support'),
    signup: t('Registration prompt'),
  }

  const update = (changes: Partial<HomeLayout>) =>
    setLayout((current) => ({ ...current, ...changes }))
  const moveSection = (index: number, direction: 'up' | 'down') => {
    const target = index + (direction === 'up' ? -1 : 1)
    if (target < 0 || target >= layout.sections.length) return
    const next = [...layout.sections]
    next.splice(target, 0, ...next.splice(index, 1))
    update({ sections: next })
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={t('Home Page Content')}
      description={t(
        'Apply your edits, then save the site settings to publish the selected page.'
      )}
      contentClassName='sm:max-w-[96vw] xl:max-w-7xl'
      bodyClassName='grid gap-5 lg:h-[65vh] lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)]'
      footer={
        <>
          <Button type='button' variant='outline' onClick={props.onClose}>
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={invalid || (mode === 'custom' && !content.trim())}
            onClick={() =>
              props.onApply(
                mode === 'layout' ? serializeHomeLayout(layout) : content
              )
            }
          >
            {t('Apply')}
          </Button>
        </>
      }
    >
      <div className='min-h-0 min-w-0 space-y-4 px-1 py-1 lg:overflow-y-auto lg:pr-3'>
        <Tabs
          value={mode}
          onValueChange={(value) =>
            setMode(value === 'custom' ? 'custom' : 'layout')
          }
        >
          <TabsList className='h-auto w-full'>
            <TabsTrigger value='layout' className='h-auto whitespace-normal'>
              {t('Modular home page')}
            </TabsTrigger>
            <TabsTrigger value='custom' className='h-auto whitespace-normal'>
              {t('Custom Home Page')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {mode === 'custom' ? (
          <div className='space-y-2'>
            <Label htmlFor={`${id}-custom`}>{t('Markdown, HTML or URL')}</Label>
            <Textarea
              id={`${id}-custom`}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={10}
              placeholder={t('Welcome to our New API...')}
            />
            {customInvalid && (
              <p role='alert' className='text-destructive text-sm'>
                {t('Edit this layout in the modular home page tab.')}
              </p>
            )}
          </div>
        ) : (
          <>
            <SettingsControlGroup>
              <Label htmlFor={`${id}-title`}>{t('Title')}</Label>
              <Input
                id={`${id}-title`}
                value={layout.title}
                placeholder={t('Default')}
                onChange={(e) => update({ title: e.target.value })}
              />
              <Label htmlFor={`${id}-description`}>{t('Description')}</Label>
              <Textarea
                id={`${id}-description`}
                value={layout.description}
                placeholder={t('Default')}
                onChange={(e) => update({ description: e.target.value })}
              />
            </SettingsControlGroup>
            <div className='space-y-2'>
              <h3 className='text-sm font-semibold'>
                {t('Section order and visibility')}
              </h3>
              <Reorder.Group
                as='ol'
                axis='y'
                values={layout.sections}
                onReorder={(next) => update({ sections: next })}
                className='space-y-1.5'
              >
                {layout.sections.map((section, index) => (
                  <AutoGroupOrderItem
                    key={section}
                    value={section}
                    group={sections[section]}
                    index={index}
                    count={layout.sections.length}
                    onMove={moveSection}
                    leading={
                      <Switch
                        size='sm'
                        aria-label={sections[section]}
                        checked={!layout.hidden.includes(section)}
                        onCheckedChange={(checked) =>
                          update({
                            hidden: checked
                              ? layout.hidden.filter((item) => item !== section)
                              : [...layout.hidden, section],
                          })
                        }
                      />
                    }
                  />
                ))}
              </Reorder.Group>
            </div>
            <SettingsControlGroup>
              <h3 className='text-sm font-semibold'>
                {t('Home page buttons')}
              </h3>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Buttons follow registration and navigation settings. Leave labels blank to use the default translations.'
                )}
              </p>
              {homeButtons.map((key) => {
                const button = layout.buttons[key]
                const label = buttonLabels[key]
                const changeButton = (changes: Partial<typeof button>) =>
                  update({
                    buttons: {
                      ...layout.buttons,
                      [key]: { ...button, ...changes },
                    },
                  })
                return (
                  <div key={key} className='space-y-1.5'>
                    <Label htmlFor={`${id}-${key}`}>{label}</Label>
                    <div className='flex min-w-0 items-center gap-3'>
                      <Input
                        id={`${id}-${key}`}
                        value={button.label}
                        placeholder={label}
                        disabled={!button.enabled}
                        onChange={(e) =>
                          changeButton({ label: e.target.value })
                        }
                      />
                      <Switch
                        aria-label={label}
                        size='sm'
                        checked={button.enabled}
                        onCheckedChange={(enabled) => changeButton({ enabled })}
                      />
                    </div>
                  </div>
                )
              })}
              <Label htmlFor={`${id}-community-url`}>
                {t('Public community URL')}
              </Label>
              <Input
                id={`${id}-community-url`}
                value={layout.communityUrl}
                aria-invalid={linkInvalid}
                placeholder='https://example.com/community'
                onChange={(e) =>
                  update({ communityUrl: e.target.value.trim() })
                }
              />
              {linkInvalid && (
                <p className='text-destructive text-xs' role='alert'>
                  {t('Provide a valid URL starting with http:// or https://')}
                </p>
              )}
            </SettingsControlGroup>
          </>
        )}
      </div>
      <div className='flex min-h-0 min-w-0 flex-col gap-2'>
        <h3 className='text-sm font-semibold'>{t('Preview')}</h3>
        {mode === 'layout' && (
          <p className='text-muted-foreground text-xs'>
            {t(
              'Preview shows visitor buttons. Models and prices reflect your account.'
            )}
          </p>
        )}
        <div
          className='bg-background h-96 overflow-auto rounded-md border lg:h-auto lg:flex-1'
          aria-label={t('Preview')}
          role='region'
          tabIndex={0}
        >
          {mode === 'layout' ? (
            <div inert>
              <Suspense fallback={<Skeleton className='h-96' />}>
                <HomePreview layout={preview} authenticated={false} preview />
              </Suspense>
            </div>
          ) : (
            <CustomContentPreview content={previewContent} />
          )}
        </div>
      </div>
    </Dialog>
  )
}

function CustomContentPreview(props: { content: string }) {
  const { t } = useTranslation()
  if (isHttpUrl(props.content)) {
    return (
      <Button
        render={
          <a href={props.content} target='_blank' rel='noopener noreferrer' />
        }
        variant='outline'
        className='m-4'
      >
        {t('Open in new tab')}
      </Button>
    )
  }
  return (
    <RichContent
      content={props.content}
      mode={isLikelyHtml(props.content) ? 'html' : 'markdown'}
      htmlVariant='isolated'
      className='p-4'
    />
  )
}
