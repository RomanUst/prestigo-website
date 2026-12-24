'use client'

import React from 'react'

// Phase 100 plan 38 (UWR-03): a render fault inside one admin section stays in that section. There is no error.tsx
// under the admin routes on purpose: a route-level screen would still replace the whole page, during dispatch work.

/** The fixed line shown instead of the section. It never carries text of the error, which may hold stored text. */
const FAULT_LINE = 'This part could not be shown. Reload the page.'
const FAULT_LOG = '[admin/section-boundary] code=render_fault'

interface AdminSectionBoundaryProps {
  children: React.ReactNode
  /** When it changes, the children are tried again: a view that moves to another record is not stuck on the line. */
  resetKey?: string | number
}

type State = { failed: boolean }

export default class AdminSectionBoundary extends React.Component<AdminSectionBoundaryProps, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch() {
    console.error(FAULT_LOG)
  }

  // Only a fault that was already on screen is retried, so a child that fails for the new key is not tried twice.
  componentDidUpdate(previous: AdminSectionBoundaryProps, previousState: State) {
    if (previousState.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <p data-testid="admin-section-fault" style={lineStyle}>
        {FAULT_LINE}
      </p>
    )
  }
}

const lineStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text-muted)',
  lineHeight: 1.5,
  margin: 0,
}
