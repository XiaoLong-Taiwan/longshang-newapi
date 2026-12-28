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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { LanguageSwitcher } from '@/components/language-switcher'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Form } from '@/components/ui/form'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { useSystemConfig } from '@/hooks/use-system-config'
import { handleServerError } from '@/lib/handle-server-error'
import { accountPasswordSchema } from '@/lib/password-policy'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { buildSetupPayload, getSetupStatus, submitSetup } from './api'
import { AdminStep } from './components/admin-step'
import { CompleteStep } from './components/complete-step'
import { DatabaseStep } from './components/database-step'
import { StepNavigation } from './components/step-navigation'
import { UsageModeStep } from './components/usage-mode-step'
import type { SetupFormValues } from './types'

const STEPS = [
  {
    titleKey: 'Database check',
    descriptionKey: 'Verify your database connection',
  },
  {
    titleKey: 'Administrator account',
    descriptionKey: 'Create credentials for the root user',
  },
  {
    titleKey: 'Usage mode',
    descriptionKey: 'Choose how the platform will operate',
  },
  {
    titleKey: 'Review & initialize',
    descriptionKey: 'Confirm settings and finish setup',
  },
]

const DEFAULT_FORM_VALUES: SetupFormValues = {
  username: '',
  password: '',
  confirmPassword: '',
  usageMode: 'external',
}

export function SetupWizard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { systemName, logo, loading: systemConfigLoading } = useSystemConfig()

  const [currentStep, setCurrentStep] = useState(0)
  const [stepsVisible, setStepsVisible] = useState(false)
  const submitting = useRef(false)
  const progressLabel = t('Step {{current}} of {{total}}: {{label}}', {
    current: currentStep + 1,
    total: STEPS.length,
    label: t(STEPS[currentStep].titleKey),
  })

  const form = useForm<SetupFormValues>({
    defaultValues: DEFAULT_FORM_VALUES,
    mode: 'onBlur',
  })

  const [username, usageMode] = useWatch({
    control: form.control,
    name: ['username', 'usageMode'],
  })

  const {
    data: statusResponse,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['setup-status'],
    queryFn: async () => {
      const response = requireServerSuccess(await getSetupStatus())
      if (
        !response?.success ||
        typeof response.data?.status !== 'boolean' ||
        typeof response.data?.root_init !== 'boolean'
      ) {
        throw new Error('Failed to load setup status')
      }
      return response
    },
    retry: false,
  })

  const setupStatus = statusResponse?.data
  const ready = !!setupStatus && !setupStatus.status && !isError
  const mutation = useMutation({
    mutationKey: ['setup-submit'],
    mutationFn: submitSetup,
    onSuccess: async (response) => {
      if (response.success) {
        toast.success(t('System initialized successfully! Redirecting…'))
        await queryClient.invalidateQueries({ queryKey: ['setup-status'] })
        setTimeout(() => {
          navigate({ to: '/' })
        }, 1200)
      } else {
        handleServerError(
          response,
          t('Initialization failed, please try again.')
        )
      }
    },
    onSettled: (response) => {
      if (!response?.success) submitting.current = false
    },
    onError: (error) => {
      handleServerError(error, t('Failed to initialize system'))
    },
  })

  useEffect(() => {
    if (!statusResponse) return

    if (!statusResponse.success) {
      handleServerError(statusResponse, t('Failed to load setup status'))
      return
    }

    const status = statusResponse.data
    if (!status) return

    if (status.status) {
      navigate({ to: '/' })
      return
    }

    // Pre-fill usage mode if backend echoes it
    if (status.SelfUseModeEnabled) {
      form.setValue('usageMode', 'self', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
    } else if (status.DemoSiteEnabled) {
      form.setValue('usageMode', 'demo', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
    } else {
      form.setValue('usageMode', 'external', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
    }
  }, [statusResponse, navigate, form, t])

  useEffect(() => {
    if (!setupStatus) return

    // Reset admin fields when backend reports they are already initialized
    if (setupStatus.root_init) {
      form.setValue('username', '', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
      form.setValue('password', '', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
      form.setValue('confirmPassword', '', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
    }
  }, [setupStatus, form])

  const currentStepComponent = useMemo(() => {
    if (currentStep === 0) {
      return <DatabaseStep status={setupStatus} />
    }
    if (currentStep === 1) {
      return (
        <AdminStep
          form={form}
          rootInitialized={Boolean(setupStatus?.root_init)}
        />
      )
    }
    if (currentStep === 2) {
      return <UsageModeStep form={form} />
    }
    return (
      <CompleteStep status={setupStatus} values={{ username, usageMode }} />
    )
  }, [currentStep, setupStatus, form, username, usageMode])

  const validateAdminStep = () => {
    if (setupStatus?.root_init) return true

    const username = form.getValues('username')?.trim()
    const password = form.getValues('password')
    const confirmPassword = form.getValues('confirmPassword')

    if (!username) {
      form.setError(
        'username',
        {
          type: 'manual',
          message: t('Please enter an administrator username'),
        },
        { shouldFocus: true }
      )
      toast.error(t('Please enter an administrator username'))
      return false
    }

    if (!accountPasswordSchema.safeParse(password).success) {
      form.setError(
        'password',
        {
          type: 'manual',
          message: t('Password must contain between 8 and 128 characters.'),
        },
        { shouldFocus: true }
      )
      toast.error(t('Password must contain between 8 and 128 characters.'))
      return false
    }

    if (password !== confirmPassword) {
      form.setError(
        'confirmPassword',
        {
          type: 'manual',
          message: t('Passwords do not match'),
        },
        { shouldFocus: true }
      )
      toast.error(t('Passwords do not match'))
      return false
    }

    return true
  }

  const validateUsageModeStep = () => {
    const usageMode = form.getValues('usageMode')
    if (!usageMode) {
      form.setError(
        'usageMode',
        {
          type: 'manual',
          message: t('Select a usage mode to continue'),
        },
        { shouldFocus: true }
      )
      toast.error(t('Select a usage mode to continue'))
      return false
    }
    return true
  }

  const handleNextStep = () => {
    if (currentStep === 1 && !validateAdminStep()) return
    if (currentStep === 2 && !validateUsageModeStep()) return

    setStepsVisible(false)
    setCurrentStep(Math.min(currentStep + 1, STEPS.length - 1))
  }

  const handlePreviousStep = () => {
    setStepsVisible(false)
    setCurrentStep(Math.max(currentStep - 1, 0))
  }

  const handleSubmit = () => {
    if (!ready || submitting.current || currentStep !== STEPS.length - 1) return
    const adminValid = validateAdminStep()
    const usageValid = validateUsageModeStep()
    if (!adminValid || !usageValid) {
      setCurrentStep(!adminValid ? 1 : 2)
      return
    }

    const payload = buildSetupPayload(
      form.getValues(),
      Boolean(setupStatus?.root_init)
    )

    submitting.current = true
    mutation.mutate(payload)
  }

  return (
    <div className='bg-muted/40 relative min-h-svh py-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:py-10'>
      <div className='absolute top-4 right-4 sm:top-6 sm:right-6'>
        <LanguageSwitcher />
      </div>
      <div className='container mx-auto flex max-w-5xl flex-col gap-4 px-3 sm:px-6 lg:gap-8'>
        <div className='flex min-h-9 items-center gap-2 pe-12 lg:flex-col lg:gap-3 lg:pe-0'>
          <div className='relative size-9 shrink-0 lg:size-12'>
            {systemConfigLoading ? (
              <Skeleton className='absolute inset-0 rounded-md' />
            ) : (
              <img
                src={logo}
                alt={t('System logo')}
                className='size-9 rounded-md object-cover shadow-sm lg:size-12'
              />
            )}
          </div>
          {systemConfigLoading ? (
            <Skeleton className='h-7 w-40' />
          ) : (
            <h1 className='min-w-0 text-lg font-semibold tracking-tight wrap-anywhere lg:text-2xl'>
              {t('Initialize')} {systemName}
            </h1>
          )}
          <p className='text-muted-foreground hidden text-center text-base lg:block'>
            {t(
              'Follow the guided steps to prepare your workspace before the first login.'
            )}
          </p>
        </div>

        <Card className='min-w-0 gap-4 py-4 shadow-lg lg:gap-6 lg:py-6'>
          <CardHeader className='hidden space-y-2 lg:block'>
            <CardTitle className='text-xl font-semibold'>
              {t('System setup wizard')}
            </CardTitle>
            <CardDescription>
              {t('Complete these steps to finish the initial installation.')}
            </CardDescription>
          </CardHeader>

          <CardContent className='min-w-0 space-y-4 px-3 sm:px-6 lg:space-y-6'>
            <div className='space-y-2 lg:hidden'>
              <Button
                type='button'
                variant='ghost'
                aria-expanded={stepsVisible}
                aria-controls='setup-steps'
                onClick={() => setStepsVisible(!stepsVisible)}
                className='h-auto min-h-11 w-full justify-between px-0 py-1 text-left whitespace-normal'
              >
                <span aria-live='polite' className='min-w-0 wrap-anywhere'>
                  {progressLabel}
                </span>
                <ChevronDown
                  aria-hidden='true'
                  className={cn('size-4', stepsVisible && 'rotate-180')}
                />
              </Button>
              <Progress
                value={currentStep + 1}
                max={STEPS.length}
                aria-label={progressLabel}
              />
            </div>
            <ol
              id='setup-steps'
              className={cn(
                'gap-2 sm:grid-cols-2 lg:grid lg:grid-cols-4 lg:gap-3',
                stepsVisible ? 'grid' : 'hidden'
              )}
            >
              {STEPS.map((step, index) => {
                const isActive = currentStep === index
                const isCompleted = currentStep > index
                return (
                  <li
                    key={step.titleKey}
                    aria-current={isActive ? 'step' : undefined}
                    className={cn('rounded-xl border p-3', {
                      'border-primary ring-primary/20 ring-2': isActive,
                      'border-primary/40 bg-primary/5':
                        !isActive && isCompleted,
                      'border-muted bg-card': !isActive && !isCompleted,
                    })}
                  >
                    <div className='flex items-start gap-3'>
                      <span
                        className={cn(
                          'flex size-6 shrink-0 items-center justify-center rounded-md border text-xs font-semibold',
                          isActive || isCompleted
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-muted-foreground/40 text-muted-foreground'
                        )}
                      >
                        {index + 1}
                      </span>
                      <div className='min-w-0 space-y-1 wrap-anywhere'>
                        <p className='text-sm font-semibold'>
                          {t(step.titleKey)}
                        </p>
                        <p className='text-muted-foreground text-xs'>
                          {t(step.descriptionKey)}
                        </p>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ol>

            {(isLoading || (!ready && !isError)) && (
              <LoadingState message={t('Loading setup status…')} />
            )}
            {!isLoading && isError && (
              <ErrorState
                title={t('We could not load the setup status.')}
                onRetry={() => refetch()}
              />
            )}
            {ready && (
              <Form {...form}>
                <form
                  className='space-y-6'
                  onSubmit={(event) => event.preventDefault()}
                >
                  {currentStepComponent}
                </form>
              </Form>
            )}
          </CardContent>

          {ready && (
            <CardFooter className='w-full justify-end border-t px-3 pt-3 sm:px-6'>
              <StepNavigation
                currentStep={currentStep}
                totalSteps={STEPS.length}
                onBack={handlePreviousStep}
                onNext={handleNextStep}
                onSubmit={handleSubmit}
                isSubmitting={
                  mutation.isPending || mutation.data?.success === true
                }
              />
            </CardFooter>
          )}
        </Card>
      </div>
    </div>
  )
}
