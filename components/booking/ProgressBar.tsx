'use client'

import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'

interface ProgressBarProps {
  currentStep: number
  completedSteps: Set<number>
  totalSteps: number
  /** Jump back to an earlier, completed step. Omit to render a static bar. */
  onStepClick?: (step: number) => void
}

export default function ProgressBar({ currentStep, completedSteps, totalSteps, onStepClick }: ProgressBarProps) {
  const t = useTranslations('Booking.progressBar')
  return (
    <div
      className="flex items-center"
      style={{ padding: '24px 0' }}
      aria-label={t('aria', { step: currentStep })}
      role="navigation"
    >
      {Array.from({ length: totalSteps }, (_, i) => {
        const step = i + 1
        const isActive = step === currentStep
        const isCompleted = completedSteps.has(step)
        const isPending = !isActive && !isCompleted
        // Only earlier steps the client already passed: forward jumps could skip validation.
        const canJump = !!onStepClick && step < currentStep && isCompleted

        const CircleTag = canJump ? 'button' : 'div'
        return (
          <div key={step} className="flex items-center flex-1 last:flex-none">
            {/* Circle — a button when the client can jump back to it */}
            <CircleTag
              {...(canJump
                ? {
                    type: 'button' as const,
                    onClick: () => onStepClick!(step),
                    'aria-label': t('goTo', { step }),
                    className: 'progress-step-jump',
                  }
                : {})}
              style={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                backgroundColor: isActive || isCompleted ? 'var(--copper)' : 'var(--anthracite-mid)',
                border: isPending ? '1px solid var(--anthracite-light)' : 'none',
                padding: 0,
                cursor: canJump ? 'pointer' : 'default',
              }}
              aria-current={isActive ? 'step' : undefined}
            >
              {isCompleted ? (
                <Check
                  size={16}
                  style={{ color: 'var(--anthracite)' }}
                  aria-hidden="true"
                />
              ) : (
                <span
                  style={{
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '9px',
                    fontWeight: 400,
                    letterSpacing: '0.1em',
                    color: isActive ? 'var(--anthracite)' : 'var(--warmgrey)',
                  }}
                >
                  {step}
                </span>
              )}
            </CircleTag>

            {/* Connector line (not rendered after last step) */}
            {step < totalSteps && (
              <div
                style={{
                  flex: 1,
                  height: 1,
                  backgroundColor:
                    isCompleted || (isActive && completedSteps.has(step - 1))
                      ? 'var(--copper)'
                      : 'var(--anthracite-light)',
                }}
                aria-hidden="true"
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
