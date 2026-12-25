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
import { useId } from 'react'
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

export function ExternalPurchaseSection(props: {
  value: string
  embedded?: boolean
  onReady?: (controls: {
    submit: () => Promise<void>
    saving: boolean
    dirty: boolean
  }) => void
}) {
  const { t } = useTranslation()
  const controlID = useId()
  const update = useUpdateOption()
  const [deletingIndex, setDeletingIndex] = React.useState<number | null>(null)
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
  React.useEffect(() => {
    props.onReady?.({
      submit: async () => {
        await settings.handleSubmit()
      },
      saving: settings.isSubmitting,
      dirty: settings.isDirty,
    })
  }, [props, settings])
  const content = (
    <>
      <FormNavigationGuard when={settings.isDirty} />
      <Form {...settings.form}>
        <SettingsForm
          as={props.embedded ? 'div' : 'form'}
          onSubmit={settings.handleSubmit}
        >
          {!props.onReady && (
            <SettingsPageFormActions
              onSave={settings.handleSubmit}
              isSaving={settings.isSubmitting}
            />
          )}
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
              <div className='flex items-end justify-end gap-3 sm:col-span-2'>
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
                  variant='ghost'
                  size='icon-sm'
                  className='text-destructive'
                  aria-label={t('Delete')}
                  title={t('Delete')}
                  onClick={() => setDeletingIndex(index)}
                >
                  <Trash2 />
                </Button>
              </div>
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
      <ConfirmDialog
        open={deletingIndex !== null}
        onOpenChange={(open) => !open && setDeletingIndex(null)}
        title={t('Delete platform')}
        desc={t('Are you sure you want to delete this purchase platform?')}
        confirmText={t('Delete')}
        destructive
        handleConfirm={() => {
          if (deletingIndex !== null) rows.remove(deletingIndex)
          setDeletingIndex(null)
        }}
      />
    </>
  )
  if (props.embedded) return content
  return (
    <SettingsSection title={t('Third-party purchase platforms')}>
      {content}
    </SettingsSection>
  )
}
