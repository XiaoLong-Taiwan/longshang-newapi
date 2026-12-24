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
import { useId } from 'react'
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
import {
  SettingsForm,
  SettingsSwitchField,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeJsonParse } from '../utils/json-parser'

const address = z
  .url()
  .refine((value) => ['https:', 'http:'].includes(new URL(value).protocol))
const schema = z.object({
  platforms: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1).max(100),
        url: address,
        logo: z.union([z.literal(''), address]),
        fee: z.string().max(200),
        enabled: z.boolean(),
      })
    )
    .max(50),
})
type Values = z.infer<typeof schema>

export function ExternalPurchaseSection(props: { value: string }) {
  const { t } = useTranslation()
  const controlID = useId()
  const update = useUpdateOption()
  const settings = useSettingsForm<Values>({
    resolver: zodResolver(schema) as Resolver<Values>,
    defaultValues: {
      platforms: safeJsonParse<Values['platforms']>(props.value || '[]', {
        fallback: [],
        silent: true,
      }),
    },
    onSubmit: async (values) => {
      await update.mutateAsync({
        key: 'ExternalPurchasePlatforms',
        value: JSON.stringify(values.platforms),
      })
    },
  })
  const rows = useFieldArray({
    control: settings.form.control,
    name: 'platforms',
    keyName: 'rowID',
  })
  return (
    <SettingsSection title={t('Third-party purchase platforms')}>
      <FormNavigationGuard when={settings.isDirty} />
      <Form {...settings.form}>
        <SettingsForm onSubmit={settings.handleSubmit}>
          <SettingsPageFormActions
            onSave={settings.handleSubmit}
            isSaving={settings.isSubmitting}
          />
          {rows.fields.map((row, index) => (
            <div
              key={row.rowID}
              className='grid gap-3 rounded-md border p-4 sm:grid-cols-2'
            >
              <FormField
                control={settings.form.control}
                name={`platforms.${index}.name`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Platform name')}</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={settings.form.control}
                name={`platforms.${index}.url`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Purchase URL')}</FormLabel>
                    <FormControl>
                      <Input {...field} type='url' />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={settings.form.control}
                name={`platforms.${index}.logo`}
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
                name={`platforms.${index}.fee`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Handling fee')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder='3% + $0.30' />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={settings.form.control}
                name={`platforms.${index}.enabled`}
                render={({ field }) => (
                  <SettingsSwitchField
                    controlId={`${controlID}-${row.id}`}
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    label={t('Enabled')}
                  />
                )}
              />
              <Button
                type='button'
                variant='outline'
                onClick={() => rows.remove(index)}
              >
                {t('Delete')}
              </Button>
            </div>
          ))}
          <Button
            type='button'
            variant='outline'
            onClick={() =>
              rows.append({
                id: crypto.randomUUID().slice(0, 32),
                name: '',
                url: '',
                logo: '',
                fee: '',
                enabled: true,
              })
            }
          >
            {t('Add platform')}
          </Button>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
