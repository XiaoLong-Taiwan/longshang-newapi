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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ShieldAlert } from 'lucide-react'
import * as React from 'react'
import {
  useController,
  useForm,
  useWatch,
  type Resolver,
} from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { RiskAcknowledgementDialog } from '@/components/risk-acknowledgement-dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Form, FormField, FormItem, FormMessage } from '@/components/ui/form'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getPaymentErrorTranslation } from '@/features/wallet/lib/payment'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import { confirmPaymentCompliance } from '../api'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { EpaySettingsFields } from './epay-settings-fields'
import { ExternalPurchaseFields } from './external-purchase-section'
import {
  EpayGatewaysEditor,
  PayPalSettingsFields,
  defaultPayPalValues,
} from './payment-gateway-editors'
import {
  CreemSettingsFields,
  GeneralPaymentFields,
  StripeSettingsFields,
} from './payment-provider-fields'
import {
  normalizePaymentValues,
  paymentEditorValues,
  paymentOptionUpdates,
  paymentSchema,
  parsePurchasePlatforms,
  type PaymentFormValues,
} from './payment-settings-form'
import { saveWaffoPancakeConfig } from './waffo-pancake-api'
import {
  WaffoPancakeSettingsSection,
  type WaffoPancakeBinding,
  type WaffoPancakeSettingsValues,
} from './waffo-pancake-settings-section'
import {
  type PayMethod,
  WaffoSettingsSection,
  type WaffoSettingsValues,
} from './waffo-settings-section'

type WaffoFormFieldValues = Omit<WaffoSettingsValues, 'WaffoPayMethods'>
type PaymentBaseFormValues = Omit<
  PaymentFormValues,
  | keyof WaffoSettingsValues
  | 'waffoBinding'
  | keyof WaffoPancakeSettingsValues
  | 'EpayGateways'
  | 'PayPal'
  | 'platforms'
>

const CURRENT_COMPLIANCE_TERMS_VERSION = 'v1'
const paymentTabContentClassName = 'mt-6 min-w-0'

type PaymentComplianceDefaults = {
  confirmed: boolean
  termsVersion: string
  confirmedAt: number
  confirmedBy: number
}

type PaymentSettingsSectionProps = {
  gatewayDefaults?: { epayGateways: string; paypal: string }
  defaultValues: PaymentBaseFormValues
  waffoDefaultValues: WaffoSettingsValues
  waffoPancakeDefaultValues: WaffoPancakeSettingsValues
  waffoPancakeProvisionedStoreID?: string
  waffoPancakeProvisionedProductID?: string
  complianceDefaults: PaymentComplianceDefaults
  externalPurchaseValue?: string
}

function parseWaffoPayMethods(value: string): PayMethod[] {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function PaymentSettingsSection({
  defaultValues,
  gatewayDefaults,
  waffoDefaultValues,
  waffoPancakeDefaultValues,
  waffoPancakeProvisionedStoreID,
  waffoPancakeProvisionedProductID,
  complianceDefaults,
  externalPurchaseValue = '[]',
}: PaymentSettingsSectionProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const updateOption = useUpdateOption()
  const initialFormValues = React.useMemo<PaymentFormValues>(
    () => ({
      platforms: parsePurchasePlatforms(externalPurchaseValue),
      waffoBinding: {
        storeID: waffoPancakeProvisionedStoreID ?? '',
        productID: waffoPancakeProvisionedProductID ?? '',
      },
      EpayGateways: gatewayDefaults?.epayGateways ?? '[]',
      PayPal: gatewayDefaults?.paypal ?? JSON.stringify(defaultPayPalValues),
      ...defaultValues,
      ...waffoDefaultValues,
      ...waffoPancakeDefaultValues,
    }),
    [
      defaultValues,
      externalPurchaseValue,
      gatewayDefaults,
      waffoDefaultValues,
      waffoPancakeDefaultValues,
      waffoPancakeProvisionedStoreID,
      waffoPancakeProvisionedProductID,
    ]
  )
  const editorValues = React.useMemo(
    () => paymentEditorValues(initialFormValues),
    [initialFormValues]
  )
  const [activeTab, setActiveTab] = React.useState('general')
  const tabs = [
    ['general', t('General')],
    ['epay', 'Epay'],
    ['epay-gateways', t('Additional Epay gateways')],
    ['paypal', 'PayPal'],
    ['stripe', t('Stripe')],
    ['creem', 'Creem'],
    ['waffo-pancake', 'Waffo Pancake'],
    ['waffo', 'Waffo'],
    ['external-purchase', t('Third-party purchase platforms')],
  ] as const
  const [showComplianceDialog, setShowComplianceDialog] = React.useState(false)
  const complianceStatements = React.useMemo(
    () => [
      t(
        'You have legally obtained authorization for the connected model APIs, accounts, keys, and quotas.'
      ),
      t(
        'You commit to using upstream APIs, accounts, keys, quotas, and service capabilities only within the scope of lawful authorization obtained from upstream service providers, model service providers, or relevant rights holders, and will not conduct unauthorized resale, trafficking, distribution, or other non-compliant commercialization.'
      ),
      t(
        'If you provide generative AI services to the public in mainland China, you will fulfill legal obligations including filing, security assessment, content safety, complaint handling, generated content labeling, log retention, and personal information protection.'
      ),
      t(
        'You commit not to use this system to implement, assist with, or indirectly implement acts that violate applicable laws and regulations, regulatory requirements, platform rules, public interests, or the lawful rights and interests of third parties.'
      ),
      t(
        'You understand and independently bear legal responsibility arising from deployment, operation, and charging behavior.'
      ),
      t(
        'You understand this compliance reminder is only for risk notice and does not constitute legal advice, a compliance review conclusion, or a guarantee of the legality of your use of this system; you should consult professional legal or compliance advisors based on your actual business scenario.'
      ),
    ],
    [t]
  )

  const complianceRequiredText = t(
    'I have read and understood the above compliance reminder, acknowledge the related legal risks, and confirm that I bear legal responsibility arising from deployment, operation, and charging behavior.'
  )
  const complianceRequiredTextParts = React.useMemo(
    () => [
      {
        type: 'input' as const,
        text: t('I have read and understood the above compliance reminder'),
      },
      { type: 'static' as const, text: t('，') },
      {
        type: 'input' as const,
        text: t('acknowledge the related legal risks'),
      },
      { type: 'static' as const, text: t('，and ') },
      {
        type: 'input' as const,
        text: t(
          'confirm that I bear legal responsibility arising from deployment'
        ),
      },
      { type: 'static' as const, text: t('、') },
      {
        type: 'input' as const,
        text: t('operation and charging behavior'),
      },
    ],
    [t]
  )

  const complianceConfirmed =
    complianceDefaults.confirmed &&
    complianceDefaults.termsVersion === CURRENT_COMPLIANCE_TERMS_VERSION

  const confirmComplianceMutation = useMutation({
    mutationFn: confirmPaymentCompliance,
    onSuccess: (data) => {
      if (data.success) {
        toast.success(t('Compliance confirmed successfully'))
        setShowComplianceDialog(false)
        queryClient.invalidateQueries({ queryKey: ['system-options'] })
      } else {
        handleServerError(data, t('Failed to confirm compliance'))
      }
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to confirm compliance'))
    },
  })

  const form = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentSchema) as Resolver<PaymentFormValues>,
    mode: 'onChange', // Enable real-time validation
    defaultValues: editorValues,
  })

  const { isSubmitting, defaultValues: savedValues } = form.formState
  useResetForm(form, isSubmitting ? undefined : editorValues)
  const {
    field: { value: waffoPancakeSelection },
  } = useController({
    control: form.control,
    name: 'waffoBinding',
  })
  const waffoPancakeSavedBinding = {
    storeID: savedValues?.waffoBinding?.storeID ?? '',
    productID: savedValues?.waffoBinding?.productID ?? '',
  }
  const setWaffoPancakeSelection = React.useCallback(
    (change: React.SetStateAction<WaffoPancakeBinding>) => {
      const next =
        typeof change === 'function'
          ? change(form.getValues('waffoBinding'))
          : change
      form.setValue('waffoBinding', next, { shouldDirty: true })
    },
    [form]
  )

  const setPaymentValue = React.useCallback(
    (
      key: keyof PaymentFormValues,
      value: PaymentFormValues[keyof PaymentFormValues]
    ) => {
      form.setValue(
        key as Parameters<typeof form.setValue>[0],
        value as Parameters<typeof form.setValue>[1],
        {
          shouldDirty: true,
          shouldValidate: true,
        }
      )
    },
    [form]
  )

  const setWaffoValue = React.useCallback(
    <K extends keyof WaffoFormFieldValues>(
      key: K,
      value: WaffoFormFieldValues[K]
    ) => {
      setPaymentValue(
        key as keyof PaymentFormValues,
        value as PaymentFormValues[keyof PaymentFormValues]
      )
    },
    [setPaymentValue]
  )

  const setWaffoPancakeValue = React.useCallback(
    <K extends keyof WaffoPancakeSettingsValues>(
      key: K,
      value: WaffoPancakeSettingsValues[K]
    ) => {
      setPaymentValue(
        key as keyof PaymentFormValues,
        value as PaymentFormValues[keyof PaymentFormValues]
      )
    },
    [setPaymentValue]
  )

  const onSubmit = async (values: PaymentFormValues) => {
    if (!complianceConfirmed) return
    const sanitized = normalizePaymentValues(values)
    const initial = normalizePaymentValues(initialFormValues)
    const updates = paymentOptionUpdates(sanitized, initial)
    const hasWaffoPancakeChanges =
      sanitized.WaffoPancakeMerchantID !== initial.WaffoPancakeMerchantID ||
      sanitized.WaffoPancakePrivateKey.length > 0 ||
      sanitized.WaffoPancakeReturnURL !== initial.WaffoPancakeReturnURL ||
      waffoPancakeSelection.storeID !== waffoPancakeSavedBinding.storeID ||
      waffoPancakeSelection.productID !== waffoPancakeSavedBinding.productID

    if (!updates.length && !hasWaffoPancakeChanges) {
      toast.info(t('No changes to save'))
      return
    }

    if (hasWaffoPancakeChanges && !sanitized.WaffoPancakeMerchantID) {
      toast.error(t('Merchant ID is required'))
      return
    }
    if (
      hasWaffoPancakeChanges &&
      (!waffoPancakeSelection.storeID || !waffoPancakeSelection.productID)
    ) {
      toast.error(t('Pick or create both a store and a product before saving.'))
      return
    }

    for (const update of updates) {
      await updateOption.mutateAsync(update)
    }
    if (!hasWaffoPancakeChanges) return

    try {
      const body = await saveWaffoPancakeConfig({
        merchantID: sanitized.WaffoPancakeMerchantID,
        privateKey: sanitized.WaffoPancakePrivateKey,
        returnURL: sanitized.WaffoPancakeReturnURL,
        storeID: waffoPancakeSelection.storeID,
        productID: waffoPancakeSelection.productID,
      })

      if (
        body?.message === 'success' &&
        typeof body.data === 'object' &&
        body.data
      ) {
        const saved = body.data as { product_id: string; store_id: string }
        const savedBinding = {
          storeID: saved.store_id,
          productID: saved.product_id,
        }
        form.resetField('waffoBinding', { defaultValue: savedBinding })
        queryClient.invalidateQueries({ queryKey: ['system-options'] })
        toast.success(t('Waffo Pancake settings saved'))
        return
      }

      const reason =
        getPaymentErrorTranslation(body) ??
        (typeof body?.data === 'string' ? body.data : undefined)
      handleServerError(body, undefined, {
        title: reason
          ? `${t('Waffo Pancake save failed')}: ${reason}`
          : t('Waffo Pancake save failed'),
      })
    } catch (error) {
      handleServerError(
        error,
        `${t('Waffo Pancake save failed')}: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  const waffoValues = useWatch({
    control: form.control,
    compute: (currentFormValues): WaffoSettingsValues => ({
      WaffoEnabled: currentFormValues.WaffoEnabled,
      WaffoApiKey: currentFormValues.WaffoApiKey,
      WaffoPrivateKey: currentFormValues.WaffoPrivateKey,
      WaffoPublicCert: currentFormValues.WaffoPublicCert,
      WaffoSandboxPublicCert: currentFormValues.WaffoSandboxPublicCert,
      WaffoSandboxApiKey: currentFormValues.WaffoSandboxApiKey,
      WaffoSandboxPrivateKey: currentFormValues.WaffoSandboxPrivateKey,
      WaffoSandbox: currentFormValues.WaffoSandbox,
      WaffoMerchantId: currentFormValues.WaffoMerchantId,
      WaffoCurrency: currentFormValues.WaffoCurrency,
      WaffoUnitPrice: currentFormValues.WaffoUnitPrice,
      WaffoMinTopUp: currentFormValues.WaffoMinTopUp,
      WaffoNotifyUrl: currentFormValues.WaffoNotifyUrl,
      WaffoReturnUrl: currentFormValues.WaffoReturnUrl,
      WaffoPayMethods: currentFormValues.WaffoPayMethods,
    }),
  })
  const waffoPayMethods = React.useMemo(
    () => parseWaffoPayMethods(waffoValues.WaffoPayMethods),
    [waffoValues.WaffoPayMethods]
  )
  const waffoPancakeValues = useWatch({
    control: form.control,
    compute: (currentFormValues): WaffoPancakeSettingsValues => ({
      WaffoPancakeMerchantID: currentFormValues.WaffoPancakeMerchantID,
      WaffoPancakePrivateKey: currentFormValues.WaffoPancakePrivateKey,
      WaffoPancakeReturnURL: currentFormValues.WaffoPancakeReturnURL,
    }),
  })

  const save = form.handleSubmit(onSubmit, (errors) => {
    if (errors.platforms) setActiveTab('external-purchase')
  })

  return (
    <SettingsSection title={t('Payment Gateway')}>
      {!complianceConfirmed ? (
        <Alert variant='destructive' className='mb-6'>
          <ShieldAlert className='h-4 w-4' />
          <AlertTitle>{t('Compliance confirmation required')}</AlertTitle>
          <AlertDescription>
            <div className='space-y-3'>
              <p>
                {t(
                  'Payment, redemption codes, subscription plans, and invitation rewards are locked until the root administrator confirms the compliance terms.'
                )}
              </p>
              <details>
                <summary className='cursor-pointer font-medium underline'>
                  {t('Details')}
                </summary>
                <ol className='mt-2 list-decimal space-y-1 pl-5'>
                  {complianceStatements.map((statement) => (
                    <li key={statement}>{statement}</li>
                  ))}
                </ol>
              </details>
            </div>
          </AlertDescription>
          <div className='col-start-2 mt-2'>
            <Button
              type='button'
              size='sm'
              variant='destructive'
              onClick={() => setShowComplianceDialog(true)}
            >
              {t('Confirm compliance')}
            </Button>
          </div>
        </Alert>
      ) : (
        <Alert className='mb-6'>
          <AlertTitle>{t('Compliance confirmed')}</AlertTitle>
          <AlertDescription>
            {t('Confirmed at {{time}} by user #{{userId}}', {
              time: complianceDefaults.confirmedAt
                ? new Date(
                    complianceDefaults.confirmedAt * 1000
                  ).toLocaleString()
                : '-',
              userId: complianceDefaults.confirmedBy || '-',
            })}
          </AlertDescription>
        </Alert>
      )}

      <RiskAcknowledgementDialog
        open={showComplianceDialog}
        onOpenChange={setShowComplianceDialog}
        title={t('Confirm compliance terms')}
        description={t(
          'This confirmation unlocks payment, redemption code, subscription plan, and invitation reward features. Please read the statements carefully.'
        )}
        items={complianceStatements}
        requiredText={complianceRequiredText}
        requiredTextParts={complianceRequiredTextParts}
        inputPrompt={t('Please type the following text to confirm:')}
        inputPlaceholder={t('Type the confirmation text here')}
        mismatchHint={t('The entered text does not match the required text.')}
        confirmText={t('Confirm and enable')}
        isLoading={confirmComplianceMutation.isPending}
        onConfirm={() => confirmComplianceMutation.mutate()}
      />

      {form.formState.dirtyFields.platforms && <FormNavigationGuard when />}
      <Form {...form}>
        <SettingsForm
          onSubmit={save}
          inert={!complianceConfirmed}
          className={cn(
            'gap-y-8 min-w-0',
            !complianceConfirmed && 'opacity-60'
          )}
          data-no-autosubmit='true'
        >
          <SettingsPageFormActions
            onSave={save}
            isSaving={updateOption.isPending || isSubmitting}
            isSaveDisabled={!complianceConfirmed}
            saveLabel='Save Settings'
          />
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className='@container/payment min-w-0'
          >
            <NativeSelect
              aria-label={t('Payment Gateway')}
              value={activeTab}
              onChange={(event) => setActiveTab(event.currentTarget.value)}
              className='w-full @4xl/payment:hidden [&_select]:min-h-11'
            >
              {tabs.map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <TabsList className='hidden w-full flex-wrap group-data-horizontal/tabs:h-auto @4xl/payment:flex'>
              {tabs.map(([value, label]) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  className='min-h-9 flex-auto whitespace-normal'
                >
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value='general' className={paymentTabContentClassName}>
              <GeneralPaymentFields />
            </TabsContent>

            <TabsContent value='epay' className={paymentTabContentClassName}>
              <EpaySettingsFields />
            </TabsContent>

            <TabsContent
              value='epay-gateways'
              className={paymentTabContentClassName}
            >
              <FormField
                control={form.control}
                name='EpayGateways'
                render={({ field }) => (
                  <FormItem>
                    <EpayGatewaysEditor
                      value={field.value}
                      onChange={field.onChange}
                    />
                    <FormMessage />
                  </FormItem>
                )}
              />
            </TabsContent>

            <TabsContent value='paypal' className={paymentTabContentClassName}>
              <FormField
                control={form.control}
                name='PayPal'
                render={({ field }) => (
                  <FormItem>
                    <PayPalSettingsFields
                      value={field.value}
                      onChange={field.onChange}
                    />
                    <FormMessage />
                  </FormItem>
                )}
              />
            </TabsContent>

            <TabsContent value='stripe' className={paymentTabContentClassName}>
              <StripeSettingsFields />
            </TabsContent>

            <TabsContent value='creem' className={paymentTabContentClassName}>
              <CreemSettingsFields />
            </TabsContent>

            <TabsContent
              value='waffo-pancake'
              className={paymentTabContentClassName}
            >
              <WaffoPancakeSettingsSection
                defaultValues={waffoPancakeDefaultValues}
                values={waffoPancakeValues}
                onValueChange={setWaffoPancakeValue}
                selectedBinding={waffoPancakeSelection}
                savedBinding={waffoPancakeSavedBinding}
                onSelectedBindingChange={setWaffoPancakeSelection}
              />
            </TabsContent>

            <TabsContent value='waffo' className={paymentTabContentClassName}>
              <WaffoSettingsSection
                values={waffoValues}
                onValueChange={setWaffoValue}
                payMethods={waffoPayMethods}
                onPayMethodsChange={(change) => {
                  const methods =
                    typeof change === 'function'
                      ? change(waffoPayMethods)
                      : change
                  setPaymentValue('WaffoPayMethods', JSON.stringify(methods))
                }}
              />
            </TabsContent>
            <TabsContent
              value='external-purchase'
              className={paymentTabContentClassName}
            >
              <ExternalPurchaseFields />
            </TabsContent>
          </Tabs>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
