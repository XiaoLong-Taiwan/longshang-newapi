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
import { ShieldAlert } from 'lucide-react'
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

import { SettingsFormGrid } from '../components/settings-form-layout'
import { PaymentTextField } from './payment-settings-fields'
import type { PaymentFormValues } from './payment-settings-form'

export function EpaySettingsFields() {
  const { t } = useTranslation()
  const { control } = useFormContext<PaymentFormValues>()
  const signType = useWatch({ control, name: 'EpaySignType' })
  return (
    <div className='space-y-4'>
      <div>
        <h3 className='text-lg font-medium'>{t('Epay Gateway')}</h3>
        <p className='text-muted-foreground text-sm'>
          {t('Configuration for Epay payment integration')}
        </p>
      </div>

      <Alert>
        <ShieldAlert className='h-4 w-4' />
        <AlertTitle>{t('Epay safety reminder')}</AlertTitle>
        <AlertDescription>
          {t(
            'Epay is a payment protocol, not a specific official website. Verify the provider yourself and do not trust random third-party Epay deployments.'
          )}
        </AlertDescription>
      </Alert>

      <SettingsFormGrid className='items-start'>
        <PaymentTextField
          name='PayAddress'
          label={t('Epay endpoint')}
          placeholder={t('https://pay.example.com')}
          description={t('Base address provided by your Epay service')}
        />
        <PaymentTextField
          name='CustomCallbackAddress'
          label={t('Callback address')}
          placeholder={t('https://gateway.example.com')}
          description={t(
            'Only enter the site origin, for example https://api.example.com. Do not include any path such as /api/user/epay/notify. Leave blank to use the server address.'
          )}
        />
        <PaymentTextField
          name='EpayId'
          label={t('Epay merchant ID')}
          placeholder='10001'
        />
        <FormField
          control={control}
          name='EpaySignType'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Signature type')}</FormLabel>
              <Select
                items={[
                  { value: 'MD5', label: 'MD5' },
                  { value: 'RSA', label: 'RSA' },
                ]}
                value={field.value}
                onValueChange={field.onChange}
              >
                <FormControl>
                  <SelectTrigger className='w-full'>
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='MD5'>MD5</SelectItem>
                    <SelectItem value='RSA'>RSA</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FormDescription>
                {t(
                  'Use the same signature type as in your Epay merchant console'
                )}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      </SettingsFormGrid>

      {signType === 'RSA' ? (
        <div className='grid gap-6 md:grid-cols-2 md:items-start'>
          <FormField
            control={control}
            name='EpayMerchantPrivateKey'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Merchant private key')}</FormLabel>
                <FormControl>
                  <Textarea
                    rows={4}
                    placeholder='MIIEvQIBADANBgkqhkiG9w0BAQEFAASC...'
                    autoComplete='off'
                    spellCheck={false}
                    className='font-mono text-xs break-all'
                    {...field}
                  />
                </FormControl>
                <FormDescription>
                  {t('Leave blank to keep the existing key')}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={control}
            name='EpayPlatformPublicKey'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Platform public key')}</FormLabel>
                <FormControl>
                  <Textarea
                    rows={4}
                    placeholder='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A...'
                    autoComplete='off'
                    spellCheck={false}
                    className='font-mono text-xs break-all'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      ) : (
        <PaymentTextField
          name='EpayKey'
          secret
          label={t('Epay secret key')}
          placeholder={t('Enter new key to update')}
          description={t('Leave blank unless rotating the secret')}
        />
      )}
    </div>
  )
}
