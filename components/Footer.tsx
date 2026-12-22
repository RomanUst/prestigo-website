import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/routing'
import { GOOGLE_MAPS_URL } from '@/lib/google-maps-url'
import { BUSINESS_PHONE_DISPLAY, BUSINESS_TEL_URL, WHATSAPP_CHAT_URL, TRIPADVISOR_URL, TRUSTPILOT_URL } from '@/lib/contact-channels'

export default function Footer() {
  const t = useTranslations('Footer')
  const serviceHrefs = [
    { href: '/services' },
    { href: '/routes' },
    { href: '/book/multi-day', isNew: true },
    { href: '/corporate' },
    { href: '/services' },
    { href: '/services' },
    { href: '/about' },
    { href: '/faq' },
  ]
  const routeHrefs = [
    { href: '/routes/prague-vienna' },
    { href: '/routes/prague-berlin' },
    { href: '/routes/prague-munich' },
    { href: '/routes/prague-budapest' },
    { href: '/routes/prague-bratislava' },
  ]
  const blogHrefs = [
    { href: '/blog/prague-airport-to-city-center' },
    { href: '/blog/prague-airport-taxi-vs-chauffeur' },
    { href: '/blog/prague-vienna-transfer-vs-train' },
  ]
  const services = t.raw('services') as string[]
  const routes = t.raw('routes') as string[]
  const blog = t.raw('blog') as string[]
  const profiles = [
    { name: 'Google', caption: t('googleCaption'), aria: t('googleAria'), href: GOOGLE_MAPS_URL, icon: (<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" /></svg>) },
    { name: 'Tripadvisor', caption: t('reviewsCaption'), aria: t('tripadvisorAria'), href: TRIPADVISOR_URL, icon: (<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"> <path d="M12.006 4.295c-2.67 0-5.338.784-7.645 2.353H0l1.963 2.135a5.997 5.997 0 0 0 4.04 10.43 5.976 5.976 0 0 0 4.075-1.6L12 19.705l1.922-2.09a5.972 5.972 0 0 0 4.072 1.598 6 6 0 0 0 6-5.998 5.982 5.982 0 0 0-1.957-4.432L24 6.648h-4.35a13.573 13.573 0 0 0-7.644-2.353zM12 6.255c1.531 0 3.063.303 4.504.903C13.943 8.138 12 10.43 12 13.1c0-2.671-1.942-4.962-4.504-5.942A11.72 11.72 0 0 1 12 6.256zM6.002 9.157a4.059 4.059 0 1 1 0 8.118 4.059 4.059 0 0 1 0-8.118zm11.992.002a4.057 4.057 0 1 1 .003 8.115 4.057 4.057 0 0 1-.003-8.115zm-11.992 1.93a2.128 2.128 0 0 0 0 4.256 2.128 2.128 0 0 0 0-4.256zm11.992 0a2.128 2.128 0 0 0 0 4.256 2.128 2.128 0 0 0 0-4.256z" /> </svg>) },
    { name: 'Trustpilot', caption: t('reviewsCaption'), aria: t('trustpilotAria'), href: TRUSTPILOT_URL, icon: (<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 17.964l5.214-1.321 2.179 6.714L12 17.964zM24 9.286h-9.179L12 .643 9.179 9.286H0l7.429 5.357-2.821 8.643 7.429-5.357 4.571-3.286L24 9.286z" /></svg>) },
    { name: 'Instagram', caption: t('followCaption'), aria: t('instagramAria'), href: 'https://www.instagram.com/rideprestigo/', icon: (<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"> <rect x="2" y="2" width="20" height="20" rx="5" ry="5" /> <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" /> <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" /> </svg>) },
    { name: 'Facebook', caption: t('followCaption'), aria: t('facebookAria'), href: 'https://www.facebook.com/profile.php?id=61574283117859&locale=cs_CZ', icon: (<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"> <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" /> </svg>) },
  ]

  return (
    <footer className="bg-anthracite-mid border-t border-anthracite-light">

      {/* CTA band */}
      <div className="border-b border-anthracite-light py-14">
        <div className="max-w-7xl mx-auto px-6 md:px-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
          <div>
            <p className="label mb-3">{t('ctaLabel')}</p>
            <h2 className="display text-[28px] md:text-[36px]">
              {t('ctaHeadlineLine1')}<br />
              <span className="display-italic">{t('ctaHeadlineLine2')}</span>
            </h2>
          </div>
          <Link href="/book" className="btn-primary flex-shrink-0">
            {t('bookNow')}
          </Link>
        </div>
      </div>

      {/* Main footer */}
      <div className="max-w-7xl mx-auto px-6 md:px-12 py-12">
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-10">

          {/* Brand */}
          <div className="md:col-span-1">
            <p className="wordmark tracking-[0.6em] mb-4">
              <span className="wordmark-presti">PRESTI</span>
              <span className="wordmark-go">GO</span>
            </p>
            <p className="body-text text-[11px]">
              {t('brandTagline1')}<br />{t('brandTagline2')}
            </p>
          </div>

          {/* Services */}
          <div>
            <p className="label mb-5">{t('servicesHeading')}</p>
            <ul className="flex flex-col gap-3">
              {serviceHrefs.map((s, i) => (
                <li key={s.href + i}>
                  <Link href={s.href} className="body-text text-[11px] hover:text-offwhite transition-colors inline-flex items-center gap-2 py-2.5 -my-2.5">
                    {services[i]}
                    {s.isNew && (
                      <span className="font-body font-light text-[10px] tracking-[0.14em] uppercase px-1.5 py-0.5 border border-copper/60 text-copper-light leading-none">{t('new')}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Routes */}
          <div>
            <p className="label mb-5">{t('routesHeading')}</p>
            <ul className="flex flex-col gap-3">
              {routeHrefs.map((r, i) => (
                <li key={r.href}>
                  <Link href={r.href} className="body-text text-[11px] hover:text-offwhite transition-colors block py-2.5 -my-2.5">
                    {routes[i]}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/routes" className="body-text text-[11px] hover:text-offwhite transition-colors block py-2.5 -my-2.5" style={{ color: 'var(--copper-light)' }}>
                  {t('viewAllRoutes')}
                </Link>
              </li>
            </ul>
          </div>

          {/* Blog */}
          <div>
            <p className="label mb-5">{t('blogHeading')}</p>
            <ul className="flex flex-col gap-3">
              {blogHrefs.map((g, i) => (
                <li key={g.href}>
                  <Link href={g.href} className="body-text text-[11px] hover:text-offwhite transition-colors block py-2.5 -my-2.5">
                    {blog[i]}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/blog" className="body-text text-[11px] hover:text-offwhite transition-colors block py-2.5 -my-2.5" style={{ color: 'var(--copper-light)' }}>
                  {t('viewAllPosts')}
                </Link>
              </li>
            </ul>
          </div>

          {/* Contact */}
          <div>
            <p className="label mb-5">{t('contactHeading')}</p>
            <ul className="flex flex-col gap-3">
              <li>
                <a href={BUSINESS_TEL_URL} className="body-text text-[11px] hover:text-offwhite transition-colors block py-2.5 -my-2.5">
                  {BUSINESS_PHONE_DISPLAY}
                </a>
              </li>
              <li>
                <a
                  href={WHATSAPP_CHAT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-3 min-h-[44px] rounded bg-[#25D366] hover:bg-[#1ebe5d] transition-colors text-[#0a0a0a] font-body font-medium text-[11px] tracking-[0.08em] uppercase"
                >
                  <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
                    <path d="M12 0C5.373 0 0 5.373 0 12c0 2.117.554 4.102 1.523 5.83L.057 23.885a.5.5 0 0 0 .606.61l6.198-1.438A11.955 11.955 0 0 0 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 0 1-5.006-1.37l-.359-.213-3.72.863.943-3.617-.234-.372A9.818 9.818 0 0 1 2.182 12C2.182 6.57 6.57 2.182 12 2.182S21.818 6.57 21.818 12 17.43 21.818 12 21.818z"/>
                  </svg>
                  {t('whatsapp')}
                </a>
              </li>
              <li>
                <a href="mailto:info@rideprestigo.com" className="body-text text-[11px] hover:text-offwhite transition-colors block py-2.5 -my-2.5 [overflow-wrap:anywhere]">
                  info@rideprestigo.com
                </a>
              </li>
              <li>
                <address className="body-text text-[11px] not-italic leading-relaxed">
                  <span className="text-offwhite">chelautotrans s.r.o.</span><br />
                  IČO: 05650801<br />
                  Czech Republic
                </address>
              </li>
              <li>
                <p className="body-text text-[11px]">{t('availability')}</p>
              </li>
            </ul>
          </div>
        </div>

        {/* Reviews & social */}
        <div className="mt-12 pt-10 border-t border-anthracite-light">
          <p className="label mb-6">{t('profilesHeading')}</p>
          <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 max-w-5xl">
            {profiles.map((p) => (
              <li key={p.name}>
                <a
                  href={p.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={p.aria}
                  className="group flex items-center gap-3 min-h-[64px] px-4 py-3 border border-anthracite-light hover:border-[var(--copper)] transition-colors"
                >
                  <span className="text-[var(--warmgrey)] group-hover:text-[var(--copper-light)] transition-colors inline-flex shrink-0">
                    {p.icon}
                  </span>
                  <span className="flex flex-col min-w-0">
                    <span className="font-body text-[12px] text-offwhite">{p.name}</span>
                    <span className="font-body font-light text-[10px] tracking-[0.12em] uppercase" style={{ color: 'var(--warmgrey)' }}>
                      {p.caption}
                    </span>
                  </span>
                </a>
              </li>
            ))}
            <li className="flex items-center">
              <a
                href="https://tourist.com/p/91102?s=website"
                target="_blank"
                rel="noopener"
                className="inline-flex items-center min-h-[64px]"
              >
                {/* Partner badge served by tourist.com (host allowed in middleware CSP img-src). */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="https://partners.tourist.com/badge/91102.svg?variant=button&theme=teal&msg=discount&d=10&lang=en&v=2"
                  height={44}
                  alt="Tourist Friendly – up to 10% off with Tourist Card"
                  loading="lazy"
                  style={{ border: 0, height: 44, width: 'auto' }}
                />
              </a>
            </li>
            <li className="flex items-center">
              <a
                href="https://connect.grdd.net/gnet/prestigo"
                target="_blank"
                rel="noopener"
                className="inline-flex items-center min-h-[64px]"
              >
                {/* Member badge served by GNet (host allowed in middleware CSP img-src). Dark logo on a
                    transparent PNG, so it sits on a light plate to stay readable on the navy footer. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="https://image.grdd.dev/cdn-cgi/image/w=450,f=auto/logos/PNGs/GNet-Connect.png"
                  width={180}
                  height={41}
                  alt="GNet Connect member"
                  loading="lazy"
                  className="bg-white rounded-sm"
                  style={{ border: 0, height: 44, width: 'auto', padding: '8px 10px' }}
                />
              </a>
            </li>
          </ul>
        </div>

        {/* Bottom bar */}
        <div className="mt-10 pt-6 border-t border-anthracite-light flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="font-body font-light text-[10px] tracking-[0.15em] uppercase" style={{ color: 'var(--warmgrey)' }}>
            {t('copyright', { year: new Date().getFullYear() })}
          </p>
          <div className="flex items-center gap-2">
            <Link
              href="/privacy"
              className="font-body font-light text-[10px] tracking-[0.15em] uppercase hover:text-offwhite transition-colors inline-flex items-center min-h-[44px] px-2"
              style={{ color: 'var(--warmgrey)' }}
            >
              {t('privacy')}
            </Link>
            <span className="text-anthracite-light" aria-hidden="true">|</span>
            <Link
              href="/terms"
              className="font-body font-light text-[10px] tracking-[0.15em] uppercase hover:text-offwhite transition-colors inline-flex items-center min-h-[44px] px-2"
              style={{ color: 'var(--warmgrey)' }}
            >
              {t('terms')}
            </Link>
          </div>
          <p className="font-body font-light italic text-[11px]" style={{ color: 'var(--warmgrey)' }}>
            {t('tagline')}
          </p>
        </div>
      </div>
    </footer>
  )
}
