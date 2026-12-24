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
import { useFieldArray, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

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

import { FormNavigationGuard } from '../components/form-navigation-guard'
import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeJsonParse } from '../utils/json-parser'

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

export function SocialRewardsSection(props: { value: string }) {
  const { t } = useTranslation()
  const update = useUpdateOption()
  const amounts = safeJsonParse<Record<string, string>>(props.value || '{}', {
    fallback: {},
    silent: true,
  })
  const settings = useSettingsForm<Values>({
    resolver: zodResolver(schema) as Resolver<Values>,
    defaultValues: {
      rewards: Object.entries(amounts).map(([provider, amount]) => ({
        provider,
        amount,
      })),
    },
    onSubmit: async (values) => {
      await update.mutateAsync({
        key: 'SocialBindingRewards',
        value: JSON.stringify(
          Object.fromEntries(
            values.rewards.map((reward) => [reward.provider, reward.amount])
          )
        ),
      })
    },
  })
  const rows = useFieldArray({
    control: settings.form.control,
    name: 'rewards',
  })
  return (
    <SettingsSection title={t('Social binding rewards')}>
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
            isSaving={settings.isSubmitting}
          />
          {rows.fields.map((row, index) => (
            <div
              key={row.id}
              className='grid gap-3 rounded-md border p-4 sm:grid-cols-[1fr_1fr_auto]'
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
              <Button
                type='button'
                variant='outline'
                className='self-end'
                onClick={() => rows.remove(index)}
              >
                {t('Delete')}
              </Button>
            </div>
          ))}
          <p className='text-muted-foreground text-xs'>
            {t('Supported identifiers')} github, discord, google, oidc, linuxdo,
            telegram, wechat, custom:123
          </p>
          {settings.form.formState.errors.rewards && (
            <p role='alert'>{t('Duplicate platform')}</p>
          )}
          <Button
            type='button'
            variant='outline'
            onClick={() => rows.append({ provider: '', amount: '0' })}
          >
            {t('Add platform')}
          </Button>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
