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
import { zodResolver } from '@hookform/resolvers/zod'
import { Trash2 } from 'lucide-react'
import * as React from 'react'
import { useFieldArray, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

import { FormNavigationGuard } from '../components/form-navigation-guard'
import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeJsonParse } from '../utils/json-parser'
import { CheckinSettingsSection } from './checkin-settings-section'

const schema = z
  .object({
    rewards: z
      .array(
        z.object({
          provider: z
            .string()
            .regex(
              /^(github|discord|google|oidc|linuxdo|telegram|wechat|custom:[1-9][0-9]*)$/
            ),
          amount: z.string().regex(/^\d+(\.\d+)?$/),
          name: z.string().max(100),
          logo: z.union([z.literal(''), z.url()]),
          enabled: z.boolean(),
        })
      )
      .max(100),
  })
  .refine(
    (value) =>
      new Set(value.rewards.map((reward) => reward.provider)).size ===
      value.rewards.length,
    { path: ['rewards'], message: 'Duplicate platform' }
  )
type Values = z.infer<typeof schema>

export function SocialRewardsSection(props: {
  value: string
  checkin?: { enabled: boolean; minQuota: number; maxQuota: number }
}) {
  const { t } = useTranslation()
  const update = useUpdateOption()
  const [deletingIndex, setDeletingIndex] = React.useState<number | null>(null)
  const [checkinControls, setCheckinControls] = React.useState<{
    submit: () => Promise<void>
    dirty: boolean
    saving: boolean
  } | null>(null)
  const amounts = safeJsonParse<
    Record<
      string,
      | string
      | { amount: string; name?: string; logo?: string; enabled?: boolean }
    >
  >(props.value || '{}', {
    fallback: {},
    silent: true,
  })
  const settings = useSettingsForm<Values>({
    resolver: zodResolver(schema) as Resolver<Values>,
    defaultValues: {
      rewards: Object.entries(amounts).map(([provider, entry]) => {
        const value = typeof entry === 'string' ? { amount: entry } : entry
        return {
          provider,
          amount: value.amount,
          name: value.name ?? '',
          logo: value.logo ?? '',
          enabled: value.enabled ?? true,
        }
      }),
    },
    onSubmit: async (values) => {
      await update.mutateAsync({
        key: 'SocialBindingRewards',
        value: JSON.stringify(
          Object.fromEntries(
            values.rewards.map((reward) => [
              reward.provider,
              reward.name || reward.logo || !reward.enabled
                ? {
                    amount: reward.amount,
                    name: reward.name,
                    logo: reward.logo,
                    enabled: reward.enabled,
                  }
                : reward.amount,
            ])
          )
        ),
      })
      await checkinControls?.submit()
    },
  })
  const rows = useFieldArray({
    control: settings.form.control,
    name: 'rewards',
  })
  return (
    <>
      <SettingsSection title={t('Platform rewards')}>
        <p className='text-muted-foreground text-sm'>
          {t(
            'Verified email signups can earn each platform reward once. Rewards from different platforms accumulate. Amounts are in USD.'
          )}
        </p>
        <FormNavigationGuard when={settings.isDirty} />
        <Form {...settings.form}>
          <SettingsForm onSubmit={settings.handleSubmit}>
            <SettingsPageFormActions
              onSave={settings.handleSubmit}
              isSaving={
                settings.isSubmitting || Boolean(checkinControls?.saving)
              }
              isSaveDisabled={!settings.isDirty && !checkinControls?.dirty}
              saveLabel='Save changes'
            />
            {rows.fields.map((row, index) => (
              <div
                key={row.id}
                className='grid gap-3 rounded-md border p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]'
              >
                <FormField
                  control={settings.form.control}
                  name={`rewards.${index}.provider`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Platform identifier')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder='discord' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={settings.form.control}
                  name={`rewards.${index}.name`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Display name')}</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={settings.form.control}
                  name={`rewards.${index}.amount`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Reward amount (USD)')}</FormLabel>
                      <FormControl>
                        <Input {...field} type='number' min='0' step='any' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={settings.form.control}
                  name={`rewards.${index}.logo`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Logo image URL')}</FormLabel>
                      <FormControl>
                        <Input {...field} type='url' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={settings.form.control}
                  name={`rewards.${index}.enabled`}
                  render={({ field }) => (
                    <FormItem className='flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-4'>
                      <FormLabel className='cursor-pointer'>
                        {t(field.value ? 'Enabled' : 'Disabled')}
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                          aria-label={t('Enabled')}
                        />
                      </FormControl>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        className='text-destructive'
                        aria-label={t('Delete')}
                        title={t('Delete')}
                        onClick={() => setDeletingIndex(index)}
                      >
                        <Trash2 />
                      </Button>
                    </FormItem>
                  )}
                />
              </div>
            ))}
            <p className='text-muted-foreground text-xs'>
              {t('Supported identifiers')} github, discord, google, oidc,
              linuxdo, telegram, wechat, custom:123
            </p>
            {settings.form.formState.errors.rewards && (
              <p role='alert'>{t('Duplicate platform')}</p>
            )}
            <Button
              type='button'
              variant='outline'
              onClick={() =>
                rows.append({
                  provider: '',
                  amount: '0',
                  name: '',
                  logo: '',
                  enabled: true,
                })
              }
            >
              {t('Add platform')}
            </Button>
            <ConfirmDialog
              open={deletingIndex !== null}
              onOpenChange={(open) => !open && setDeletingIndex(null)}
              title={t('Delete platform')}
              desc={t('Are you sure you want to delete this reward platform?')}
              confirmText={t('Delete')}
              destructive
              handleConfirm={() => {
                if (deletingIndex !== null) rows.remove(deletingIndex)
                setDeletingIndex(null)
              }}
            />
          </SettingsForm>
        </Form>
      </SettingsSection>
      {props.checkin && (
        <CheckinSettingsSection
          defaultValues={props.checkin}
          onReady={setCheckinControls}
        />
      )}
    </>
  )
}
