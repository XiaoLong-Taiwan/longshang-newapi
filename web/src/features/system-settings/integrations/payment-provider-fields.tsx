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
import { useId } from 'react'
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { FormField } from '@/components/ui/form'

import {
  SettingsFormGrid,
  SettingsSwitchField,
} from '../components/settings-form-layout'
import { AmountDiscountVisualEditor } from './amount-discount-visual-editor'
import { AmountOptionsVisualEditor } from './amount-options-visual-editor'
import { CreemProductsVisualEditor } from './creem-products-visual-editor'
import { PaymentMethodsVisualEditor } from './payment-methods-visual-editor'
import {
  PaymentAmountField,
  PaymentJsonField,
  PaymentTextField,
} from './payment-settings-fields'
import type { PaymentFormValues } from './payment-settings-form'

export function GeneralPaymentFields() {
  const { t } = useTranslation()
  return (
    <div className='grid min-w-0 gap-4'>
      <div>
        <h3 className='text-lg font-medium'>{t('General Settings')}</h3>
        <p className='text-muted-foreground text-sm'>
          {t('Shared configuration for all payment gateways')}
        </p>
      </div>
      <SettingsFormGrid>
        <PaymentAmountField
          name='Price'
          label={t('Price (local currency / USD)')}
          description={t(
            'How much to charge for each US dollar of balance (Epay)'
          )}
        />
        <PaymentAmountField
          name='MinTopUp'
          label={t('Minimum top-up (USD)')}
          description={t('Smallest USD amount users can recharge (Epay)')}
        />
      </SettingsFormGrid>
      <PaymentJsonField
        name='PayMethods'
        label={t('Payment methods')}
        editor={PaymentMethodsVisualEditor}
        placeholder={t('[{"name":"支付宝","type":"alipay","icon":"SiAlipay"}]')}
        description={t(
          'Configured as PayMethods JSON. The type value decides which payment flow is used: stripe for Stripe, waffo_pancake for Waffo Pancake, and other values are sent to Epay as the type parameter.'
        )}
      />
      <SettingsFormGrid className='items-start'>
        <PaymentJsonField
          name='AmountOptions'
          label={t('Top-up amount options')}
          editor={AmountOptionsVisualEditor}
          placeholder='[10, 20, 50, 100]'
          description={t('Preset recharge amounts (JSON array)')}
        />
        <PaymentJsonField
          name='AmountDiscount'
          label={t('Amount discount')}
          editor={AmountDiscountVisualEditor}
          placeholder='{"100":0.95,"200":0.9}'
          description={t('Discount map by recharge amount (JSON object)')}
        />
      </SettingsFormGrid>
    </div>
  )
}

function WebhookInfo(props: { provider: 'stripe' | 'creem' }) {
  const { t } = useTranslation()
  return (
    <Alert>
      <AlertTitle>{t('Webhook Configuration:')}</AlertTitle>
      <AlertDescription>
        <ul className='grid gap-1 [overflow-wrap:anywhere]'>
          <li>
            {t('Webhook URL:')}{' '}
            <code>{`<ServerAddress>/api/${props.provider}/webhook`}</code>
          </li>
          {props.provider === 'stripe' ? (
            <>
              <li>
                {t('Required events:')}{' '}
                <code>{t('checkout.session.completed')}</code> {t('and')}{' '}
                <code>{t('checkout.session.expired')}</code>
              </li>
              <li>
                {t('Configure at:')}{' '}
                <a
                  href='https://dashboard.stripe.com/developers'
                  target='_blank'
                  rel='noopener noreferrer'
                  className='underline hover:no-underline'
                >
                  {t('Stripe Dashboard')}
                </a>
              </li>
            </>
          ) : (
            <li>{t('Configure in your Creem dashboard')}</li>
          )}
        </ul>
      </AlertDescription>
    </Alert>
  )
}

export function StripeSettingsFields() {
  const { t } = useTranslation()
  const { control } = useFormContext<PaymentFormValues>()
  const switchId = useId()
  return (
    <div className='grid min-w-0 gap-4'>
      <div>
        <h3 className='text-lg font-medium'>{t('Stripe Gateway')}</h3>
        <p className='text-muted-foreground text-sm'>
          {t('Configuration for Stripe payment integration')}
        </p>
      </div>
      <WebhookInfo provider='stripe' />
      <SettingsFormGrid>
        <PaymentTextField
          name='StripeApiSecret'
          secret
          label={t('API secret')}
          placeholder={t('sk_xxx or rk_xxx')}
          description={t('Stripe API key (leave blank unless updating)')}
        />
        <PaymentTextField
          name='StripeWebhookSecret'
          secret
          label={t('Webhook secret')}
          placeholder={t('whsec_xxx')}
          description={t(
            'Webhook signing secret (leave blank unless updating)'
          )}
        />
        <PaymentTextField
          name='StripePriceId'
          label={t('Price ID')}
          placeholder={t('price_xxx')}
          description={t('Stripe product price ID')}
        />
        <FormField
          control={control}
          name='StripePromotionCodesEnabled'
          render={({ field }) => (
            <SettingsSwitchField
              controlId={switchId}
              label={t('Promotion codes')}
              description={t('Allow users to enter promo codes')}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        <PaymentAmountField
          name='StripeUnitPrice'
          label={t('Unit price (local currency / USD)')}
          description={t('e.g., 8 means 8 local currency per USD')}
        />
        <PaymentAmountField
          name='StripeMinTopUp'
          label={t('Minimum top-up (USD)')}
          description={t('Minimum recharge amount in USD')}
        />
      </SettingsFormGrid>
    </div>
  )
}

export function CreemSettingsFields() {
  const { t } = useTranslation()
  const { control } = useFormContext<PaymentFormValues>()
  const switchId = useId()
  return (
    <div className='grid min-w-0 gap-4'>
      <div>
        <h3 className='text-lg font-medium'>{t('Creem Gateway')}</h3>
        <p className='text-muted-foreground text-sm'>
          {t('Configuration for Creem payment integration')}
        </p>
      </div>
      <WebhookInfo provider='creem' />
      <SettingsFormGrid>
        <PaymentTextField
          name='CreemApiKey'
          secret
          label={t('API Key')}
          placeholder={t('Enter Creem API key')}
          description={t('Creem API key (leave blank unless updating)')}
        />
        <PaymentTextField
          name='CreemWebhookSecret'
          secret
          label={t('Webhook Secret')}
          placeholder={t('Enter webhook secret')}
          description={t(
            'Webhook signing secret (leave blank unless updating)'
          )}
        />
      </SettingsFormGrid>
      <FormField
        control={control}
        name='CreemTestMode'
        render={({ field }) => (
          <SettingsSwitchField
            controlId={switchId}
            checked={field.value}
            onCheckedChange={field.onChange}
            label={t('Test Mode')}
            description={t('Enable test mode for Creem payments')}
          />
        )}
      />
      <PaymentJsonField
        name='CreemProducts'
        label={t('Products')}
        editor={CreemProductsVisualEditor}
        placeholder='[{"name":"Basic","productId":"prod_xxx","price":10,"quota":500000,"currency":"USD"}]'
        description={t('Configure Creem products. Provide a JSON array.')}
      />
    </div>
  )
}
