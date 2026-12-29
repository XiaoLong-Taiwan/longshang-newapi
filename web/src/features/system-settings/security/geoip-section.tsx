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
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  geoIpProviders,
  geoIpProviderName,
  type GeoIpProvider,
} from '@/lib/geoip'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const geoIpSchema = z.object({ GeoIPProvider: z.enum(geoIpProviders) })

export function GeoIpSection(props: { provider: GeoIpProvider }) {
  const { t } = useTranslation()
  const update = useUpdateOption()
  const form = useForm<z.infer<typeof geoIpSchema>>({
    resolver: zodResolver(geoIpSchema),
    values: {
      GeoIPProvider: geoIpProviders.includes(props.provider)
        ? props.provider
        : 'disabled',
    },
  })
  const { isDirty } = form.formState
  const save = form.handleSubmit((values) => {
    if (!isDirty || update.isPending) return
    update.mutate(
      { key: 'GeoIPProvider', value: values.GeoIPProvider },
      { onSuccess: () => form.reset(values) }
    )
  })

  const externalNotice = t(
    'External providers receive a public IP address only when someone clicks it to look it up.'
  )
  const descriptions = {
    disabled: t(
      'GeoIP is disabled by default. No IP addresses are shared while it is disabled.'
    ),
    mmdb: t(
      'For local lookups, set GEOIP_CITY_DB_PATH, GEOIP_ASN_DB_PATH, or both.'
    ),
    ipwhois: externalNotice,
    ipapi: externalNotice,
  }

  return (
    <SettingsSection title={t('GeoIP')}>
      <Form {...form}>
        <SettingsForm onSubmit={save}>
          <SettingsPageFormActions
            onSave={save}
            onReset={() => form.reset()}
            isSaving={update.isPending}
            isSaveDisabled={!isDirty}
            isResetDisabled={!isDirty}
          />
          <FormField
            control={form.control}
            name='GeoIPProvider'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('GeoIP source')}</FormLabel>
                <FormControl>
                  <NativeSelect
                    {...field}
                    className='w-full'
                    disabled={update.isPending}
                  >
                    {geoIpProviders.map((provider) => (
                      <NativeSelectOption key={provider} value={provider}>
                        {geoIpProviderName(provider, t)}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </FormControl>
                <FormDescription className='wrap-anywhere' aria-live='polite'>
                  {descriptions[field.value]}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
