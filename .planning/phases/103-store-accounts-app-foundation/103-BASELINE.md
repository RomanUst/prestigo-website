site_commit=53b4e4cfbc694aa3985846fcd2977487efad9ae0
tsc_errors=25
tsc_error_list_sha256=518ba69a2cde1800147ea6ba05419c6613d41bf39fefb50fad05a19417c52dbf
css_sha256=3790bc577e027a05fee91f3c1e94deb8d557555d8e337f26d6ee1f2228f0124d
css_bytes=101807
vitest_result=Test Files  13 failed | 644 passed | 2 skipped (659)
vitest_tests=Tests  46 failed | 23346 passed | 16 skipped | 138 todo (23546)
vitest_failed_files=13
build_result=ok
node=v24.14.1
npm=11.11.0
date=2026-12-29

## Test files that already failed on main at the baseline (not caused by the app)

- tests/BookingsTable.test.tsx
- tests/admin-theme-css.test.ts
- tests/booking-status-migration.test.ts
- tests/content-locale-parity.test.ts
- tests/email-policy-block.test.ts
- tests/payments-failure.test.ts
- tests/quote-builder.test.tsx
- tests/route-metadata-seo.test.ts
- tests/seo-volume-pages.test.ts
- tests/sitemap.test.ts
- tests/submit-quote.test.ts
- tests/tour-sitemap.test.ts
- tests/webhooks-stripe-payments.test.ts

Note: the trial build ran scripts/zh-hant-sync.mjs, which rewrote and created zh-hant content files; they were restored / removed, the code tree holds only the two new QA scripts.

Note on tsc_error_list_sha256: this one line was added on 2026-12-29, after the code review of the branch (finding L4). It was not taken on main at site_commit above. It was computed on the branch feat/103-driver-app with `npx tsc --noEmit --incremental false --pretty false | bash scripts/qa/driver-app-site-check.sh list-hash`, after the review had confirmed that the 25 type errors of the branch and of main are the same list. All 25 are in files under tests/ that the branch does not change. Every other line of this file is the state of main as recorded before.
