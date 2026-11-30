// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { DmsRightsBlock } from './dms-rights-block'

describe('DmsRightsBlock', () => {
  // Vitest globals are off here, so Testing Library does not clean up by itself.
  afterEach(cleanup)

  it('draws a checkbox for each of the eight rights', () => {
    render(<DmsRightsBlock contactId="c1" rights={{}} onChanged={() => {}} />)
    expect(screen.getAllByRole('checkbox')).toHaveLength(8)
  })

  it('ticks the ones that are granted', () => {
    render(
      <DmsRightsBlock contactId="c1" rights={{ dispatch_goods: true }} onChanged={() => {}} />,
    )
    // No jest-dom in this repo: Base UI exposes the state as aria-checked.
    const ticked = (name: RegExp) =>
      screen.getByRole('checkbox', { name }).getAttribute('aria-checked')
    expect(ticked(/create dispatch/i)).toBe('true')
    expect(ticked(/record payment/i)).toBe('false')
  })

  // The block sits inside the customer <form>. Enter in it must not submit the
  // customer, and a checkbox must not either — the same trap portal-access-block
  // guards with its noSubmit handler.
  it('does not submit the surrounding form', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <DmsRightsBlock contactId="c1" rights={{}} onChanged={() => {}} />
      </form>,
    )
    // jsdom has no PointerEvent, which Base UI's checkbox constructs on click;
    // and the click starts a save, so keep it off the network.
    vi.stubGlobal('PointerEvent', MouseEvent)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')))
    screen.getByRole('checkbox', { name: /place order/i }).click()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
