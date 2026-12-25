# Phase 98 deferred items

## 98-16 (found during Task 2)

- `tests/BookingsTable.test.tsx` has two failures that exist without the plan 98-16 list/panel changes (checked by running the file with `components/admin/BookingsTable.tsx` and `BookingDetailPanel.tsx` at their committed HEAD versions): "cancel dialog for a card_hold booking releases the hold and charges nothing (variant D)" and "cancel dialog for a card booking already paid by card (captured) announces a full refund (88-REVIEW T4)". Both fail on `getByRole('status')` finding more than one element in the cancel dialog. Not touched by this plan; owner of the cancel dialog (Phase 88/89) or the verifier should look.
  status: acknowledged
