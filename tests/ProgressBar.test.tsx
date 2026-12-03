import { describe, it, expect, vi } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { renderWithIntl as render } from './helpers/renderWithIntl'
import ProgressBar from '@/components/booking/ProgressBar'

describe('ProgressBar', () => {
  describe('WIZD-02: progress indicator', () => {
    it.todo('renders 6 circles')
    it.todo('active step circle has copper styling')
    it.todo('completed step shows check icon')
    it.todo('pending steps have anthracite styling')
    it.todo('has aria-label with current step')
    it.todo('active circle has aria-current="step"')
  })

  describe('jump back to an earlier step', () => {
    it('completed earlier steps are buttons that call onStepClick with their number', () => {
      const onStepClick = vi.fn()
      render(<ProgressBar currentStep={4} completedSteps={new Set([1, 2, 3])} totalSteps={6} onStepClick={onStepClick} />)
      const buttons = screen.getAllByRole('button')
      expect(buttons).toHaveLength(3)
      fireEvent.click(screen.getByRole('button', { name: 'Go back to step 2' }))
      expect(onStepClick).toHaveBeenCalledWith(2)
    })

    it('the current step and steps ahead are not clickable, even if completed earlier', () => {
      render(<ProgressBar currentStep={2} completedSteps={new Set([1, 2, 3, 4])} totalSteps={6} onStepClick={vi.fn()} />)
      expect(screen.getAllByRole('button')).toHaveLength(1)
      expect(screen.getByRole('button', { name: 'Go back to step 1' })).toBeInTheDocument()
    })

    it('without onStepClick nothing is clickable', () => {
      render(<ProgressBar currentStep={4} completedSteps={new Set([1, 2, 3])} totalSteps={6} />)
      expect(screen.queryAllByRole('button')).toHaveLength(0)
    })
  })
})
