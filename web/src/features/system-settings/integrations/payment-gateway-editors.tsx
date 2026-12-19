import { Plus, Trash2 } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { safeJsonParse } from '../utils/json-parser'
import { PaymentMethodsVisualEditor } from './payment-methods-visual-editor'

export interface EpayGatewayValues {
  id: string
  name: string
  enabled: boolean
  address: string
  merchant_id: string
  key: string
  sign_type: string
  merchant_private_key: string
  platform_public_key: string
  methods: Record<string, string>[]
}

export interface PayPalValues {
  enabled: boolean
  sandbox: boolean
  client_id: string
  client_secret: string
  webhook_id: string
  currency: 'USD'
  price_currency: 'USD' | 'CNY'
  unit_price: number
  min_topup: number
}

// eslint-disable-next-line react-refresh/only-export-components -- Shared payment form defaults are immutable configuration.
export const defaultPayPalValues: PayPalValues = {
  enabled: false,
  sandbox: false,
  client_id: '',
  client_secret: '',
  webhook_id: '',
  currency: 'USD',
  price_currency: 'USD',
  unit_price: 1,
  min_topup: 1,
}

export function EpayGatewaysEditor(props: {
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const controlID = useId()
  const parsed = safeJsonParse<EpayGatewayValues[]>(props.value || '[]', {
    fallback: [],
    silent: true,
  })
  const gateways = Array.isArray(parsed) ? parsed : []

  const updateGateway = (
    index: number,
    changes: Partial<EpayGatewayValues>
  ) => {
    props.onChange(
      JSON.stringify(
        gateways.map((gateway, position) =>
          position === index ? { ...gateway, ...changes } : gateway
        )
      )
    )
  }

  return (
    <div className='space-y-4'>
      <h3 className='text-lg font-medium'>{t('Additional Epay gateways')}</h3>
      <p className='text-muted-foreground text-sm'>
        {t(
          'Each gateway has its own merchant credentials and payment methods. Keep its ID stable while payments are pending.'
        )}
      </p>
      {gateways.map((gateway, index) => (
        <div key={gateway.id} className='space-y-4 rounded-md border p-4'>
          <div className='flex items-center justify-between gap-3'>
            <h4 className='min-w-0 truncate font-medium'>
              {gateway.name || 'Epay'}
            </h4>
            <Button
              type='button'
              variant='outline'
              size='icon-sm'
              aria-label={t('Delete gateway')}
              onClick={() =>
                props.onChange(
                  JSON.stringify(
                    gateways.filter((_, position) => position !== index)
                  )
                )
              }
            >
              <Trash2 aria-hidden='true' />
            </Button>
          </div>
          <SettingsSwitchField
            controlId={controlID + gateway.id + '-enabled'}
            checked={gateway.enabled}
            onCheckedChange={(enabled) => updateGateway(index, { enabled })}
            label={t('Enabled')}
          />
          <div className='grid gap-4 md:grid-cols-2'>
            {(
              [
                ['name', 'Name'],
                ['address', 'Epay endpoint'],
                ['merchant_id', 'Epay merchant ID'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className='space-y-2'>
                <Label htmlFor={controlID + gateway.id + key}>{t(label)}</Label>
                <Input
                  id={controlID + gateway.id + key}
                  value={gateway[key]}
                  onChange={(event) =>
                    updateGateway(index, { [key]: event.target.value })
                  }
                  autoComplete='off'
                />
              </div>
            ))}
            <div className='space-y-2'>
              <Label htmlFor={controlID + gateway.id + '-signature'}>
                {t('Signature type')}
              </Label>
              <Select
                value={gateway.sign_type}
                onValueChange={(sign_type) => {
                  if (sign_type) updateGateway(index, { sign_type })
                }}
                items={[
                  { value: 'MD5', label: 'MD5' },
                  { value: 'RSA', label: 'RSA' },
                ]}
              >
                <SelectTrigger
                  id={controlID + gateway.id + '-signature'}
                  className='w-full'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='MD5'>MD5</SelectItem>
                  <SelectItem value='RSA'>RSA</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {gateway.sign_type === 'RSA' ? (
            <div className='grid gap-4 md:grid-cols-2'>
              <div className='space-y-2'>
                <Label htmlFor={controlID + gateway.id + '-private'}>
                  {t('Merchant private key')}
                </Label>
                <Textarea
                  id={controlID + gateway.id + '-private'}
                  value={gateway.merchant_private_key}
                  onChange={(event) =>
                    updateGateway(index, {
                      merchant_private_key: event.target.value,
                    })
                  }
                  placeholder={t('Leave blank to keep the existing key')}
                  autoComplete='off'
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor={controlID + gateway.id + '-public'}>
                  {t('Platform public key')}
                </Label>
                <Textarea
                  id={controlID + gateway.id + '-public'}
                  value={gateway.platform_public_key}
                  onChange={(event) =>
                    updateGateway(index, {
                      platform_public_key: event.target.value,
                    })
                  }
                />
              </div>
            </div>
          ) : (
            <div className='space-y-2'>
              <Label htmlFor={controlID + gateway.id + '-key'}>
                {t('Epay secret key')}
              </Label>
              <Input
                id={controlID + gateway.id + '-key'}
                type='password'
                value={gateway.key}
                onChange={(event) =>
                  updateGateway(index, { key: event.target.value })
                }
                placeholder={t('Leave blank to keep the existing key')}
                autoComplete='new-password'
              />
            </div>
          )}
          <p className='text-muted-foreground text-xs'>
            {t('Gateway ID')} · {gateway.id}
          </p>
          <PaymentMethodsVisualEditor
            value={JSON.stringify(gateway.methods)}
            onChange={(value) =>
              updateGateway(index, {
                methods: JSON.parse(value) as Record<string, string>[],
              })
            }
            epayOnly
          />
        </div>
      ))}
      <Button
        type='button'
        variant='outline'
        onClick={() =>
          props.onChange(
            JSON.stringify([
              ...gateways,
              {
                id: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
                name: '',
                enabled: false,
                address: '',
                merchant_id: '',
                key: '',
                sign_type: 'MD5',
                merchant_private_key: '',
                platform_public_key: '',
                methods: [
                  { name: t('Alipay'), type: 'alipay', icon: 'SiAlipay' },
                ],
              },
            ])
          )
        }
      >
        <Plus data-icon='inline-start' />
        {t('Add gateway')}
      </Button>
    </div>
  )
}

export function PayPalSettingsFields(props: {
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const controlID = useId()
  const parsed = safeJsonParse<Partial<PayPalValues>>(props.value || '{}', {
    fallback: {},
    silent: true,
  })
  const settings = { ...defaultPayPalValues, ...parsed }
  const updateSettings = (changes: Partial<PayPalValues>) =>
    props.onChange(JSON.stringify({ ...settings, ...changes }))

  return (
    <div className='space-y-4 rounded-md border p-4'>
      <h3 className='text-lg font-medium'>PayPal</h3>
      <SettingsSwitchField
        controlId={controlID + '-enabled'}
        checked={settings.enabled}
        onCheckedChange={(enabled) => updateSettings({ enabled })}
        label={t('Enabled')}
      />
      <SettingsSwitchField
        controlId={controlID + '-sandbox'}
        checked={settings.sandbox}
        onCheckedChange={(sandbox) => updateSettings({ sandbox })}
        label={t('Sandbox mode')}
      />
      <div className='space-y-2'>
        <Label htmlFor={controlID + '-price-currency'}>
          {t('Pricing currency')}
        </Label>
        <Select
          value={settings.price_currency}
          onValueChange={(value) => {
            if (value === 'USD' || value === 'CNY') {
              updateSettings({ price_currency: value })
            }
          }}
          items={[
            { value: 'USD', label: 'USD' },
            { value: 'CNY', label: 'CNY' },
          ]}
        >
          <SelectTrigger id={controlID + '-price-currency'} className='w-full'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='USD'>USD</SelectItem>
            <SelectItem value='CNY'>CNY</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className='grid gap-4 md:grid-cols-2'>
        {(
          [
            ['client_id', 'Client ID'],
            ['client_secret', 'Client Secret'],
            ['webhook_id', 'Webhook ID'],
          ] as const
        ).map(([key, label]) => (
          <div key={key} className='space-y-2'>
            <Label htmlFor={controlID + key}>{t(label)}</Label>
            <Input
              id={controlID + key}
              type={key === 'client_secret' ? 'password' : 'text'}
              value={settings[key]}
              onChange={(event) =>
                updateSettings({ [key]: event.target.value })
              }
              autoComplete={key === 'client_secret' ? 'new-password' : 'off'}
              placeholder={
                key === 'client_secret'
                  ? t('Leave blank to keep the existing key')
                  : undefined
              }
            />
          </div>
        ))}
        <div className='space-y-2'>
          <Label htmlFor={controlID + '-price'}>
            {t('Unit price per USD of wallet credit')}
          </Label>
          <Input
            id={controlID + '-price'}
            type='number'
            min='0.01'
            step='0.01'
            value={settings.unit_price}
            onChange={(event) =>
              updateSettings({ unit_price: Number(event.target.value) })
            }
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor={controlID + '-minimum'}>{t('Min Top-up')}</Label>
          <Input
            id={controlID + '-minimum'}
            type='number'
            min='1'
            step='1'
            value={settings.min_topup}
            onChange={(event) =>
              updateSettings({ min_topup: Number(event.target.value) })
            }
          />
        </div>
      </div>
      <p className='text-muted-foreground text-sm'>
        {t(
          'PayPal settles in USD. CNY unit prices are converted using the latest published USD/CNY reference rate, cached daily. If unavailable, the configured USD exchange rate is used. Existing USD prices are preserved. Register CHECKOUT.ORDER.APPROVED and PAYMENT.CAPTURE.COMPLETED at the webhook URL below.'
        )}
      </p>
      <code className='bg-muted block rounded-md px-3 py-2 text-xs break-all'>
        {'<ServerAddress>/api/paypal/webhook'}
      </code>
    </div>
  )
}
