import type { Metadata } from 'next'

export const revalidate = 86400

import Image from 'next/image'
import Nav from '@/components/Nav'
import Footer from '@/components/Footer'
import Testimonials from '@/components/Testimonials'
import Divider from '@/components/Divider'
import { setRequestLocale } from 'next-intl/server'
import { getAllRoutes } from '@/lib/route-prices'
import { businessNodeDoc } from '@/lib/jsonld'
import { getPageContent } from '@/lib/page-content'
import { getAlternates, toAbsoluteUrl } from '@/lib/seo'
import { localizedHref } from '@/lib/localized-href'
import HeroRating from '@/components/HeroRating'
import { getLiveAggregateRating } from '@/lib/google-reviews'

type IntercityRoutesContent = {
  metadata: { title: string; description: string; ogTitle: string; ogDescription: string }
  serviceDescription: string
  hero: { label: string; headlineLine1: string; headlineItalic: string; intro: string; ctaPrimary: string; ctaSecondary: string; imageAlt: string }
  popularRoutesHeading: string
  viewAllRoutesText: string
  featuresHeading: string
  features: { title: string; body: string }[]
  editorialHeading: string
  editorial: string[]
  vsTrainHeading: string
  vsTrain: {
    prestigo: { heading: string; items: string[] }
    trainBus: { heading: string; items: string[] }
  }
  cta: { label: string; headingLine1: string; headingItalic: string; ctaPrimary: string; ctaSecondary: string }
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  setRequestLocale(locale)
  const content = getPageContent('services/intercity-routes', locale) as IntercityRoutesContent
  return {
    title: content.metadata.title,
    description: content.metadata.description,
    // Cross-canonical to /routes — this service page overlaps heavily with the
    // routes hub; signals are consolidated there (SEO audit M11). getAlternates
    // is called with '/routes' as the canonical target path (not this page's
    // own URL) — the single-argument convention it inherits from the pre-Phase-74 helper.
    // `locale` makes that cross-canonical self-reference the routes hub's own
    // locale URL (CR-01) rather than always the EN /routes URL.
    alternates: getAlternates('/routes', { indexable: true, locale }),
    openGraph: {
      // WR-02: og:url stays this page's OWN address (not the /routes
      // cross-canonical target) — a second, locale-scoped getAlternates()
      // call against this page's own path, since the primary `alternates`
      // above intentionally targets a different path.
      url: toAbsoluteUrl(getAlternates('/services/intercity-routes', { indexable: true, locale }).canonical),
      title: content.metadata.ogTitle,
      description: content.metadata.ogDescription,
      images: [{ url: 'https://rideprestigo.com/hero-intercity-routes.jpg', width: 1200, height: 630 }],
    },
  }
}

const breadcrumbSchema = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://rideprestigo.com' },
    { '@type': 'ListItem', position: 2, name: 'Services', item: 'https://rideprestigo.com/services' },
    { '@type': 'ListItem', position: 3, name: 'Intercity Routes', item: 'https://rideprestigo.com/services/intercity-routes' },
  ],
}

export default async function IntercityRoutesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  setRequestLocale(locale)
  const content = getPageContent('services/intercity-routes', locale) as IntercityRoutesContent
  const allRoutes = await getAllRoutes('display_order')
  const popularRoutes = allRoutes.slice(0, 6)
  const rating = (await getLiveAggregateRating())
  const businessDoc = businessNodeDoc(rating)

  const serviceSchema = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: 'Intercity Chauffeur Routes from Prague',
    description: content.serviceDescription,
    provider: { '@type': 'LocalBusiness', '@id': 'https://rideprestigo.com/#business' },
    areaServed: 'Central Europe',
    url: 'https://rideprestigo.com/services/intercity-routes',
  }

  const features = content.features
  const editorial = content.editorial

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: features.map((item) => ({
      '@type': 'Question',
      name: item.title,
      acceptedAnswer: { '@type': 'Answer', text: item.body },
    })),
  }

  return (
    <main id="main-content">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(serviceSchema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }} />
      {businessDoc && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(businessDoc) }} />}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      <Nav />

      {/* Hero */}
      <section className="relative overflow-hidden" style={{ minHeight: '560px' }}>
        <div className="absolute inset-0">
          <Image src="/hero-intercity-routes.jpg" alt={content.hero.imageAlt} fill priority sizes="100vw" style={{ objectFit: 'cover', filter: 'brightness(0.38)' }} />
        </div>
        <div className="relative z-10 max-w-7xl mx-auto px-6 md:px-12 pt-40 pb-20">
          <p className="label mb-6">{content.hero.label}</p>
          <span className="copper-line mb-8 block" />
          <h1 className="display text-[length:clamp(30px,10vw,40px)] md:text-[56px] max-w-2xl">
            {content.hero.headlineLine1} <br />
            <span className="display-italic">{content.hero.headlineItalic}</span>
          </h1>
          <p className="body-text text-[13px] mt-6 max-w-lg" style={{ lineHeight: '1.9' }}>
            {content.hero.intro}
          </p>
          <div className="mt-10 flex flex-wrap gap-4">
            <a href={localizedHref(locale, '/routes')} className="btn-primary">{content.hero.ctaPrimary}</a>
            <a href={localizedHref(locale, '/book')} className="btn-secondary">{content.hero.ctaSecondary}</a>
          </div>
          {rating && <HeroRating ratingValue={rating.ratingValue} reviewCount={rating.reviewCount} className="mt-8 inline-flex items-center gap-3" />}
        </div>
      </section>

      <Divider />

      {/* Popular routes */}
      <section className="bg-anthracite-mid py-16 md:py-24">
        <div className="max-w-7xl mx-auto px-6 md:px-12">
          <p className="label mb-6">{content.popularRoutesHeading}</p>
          <span className="copper-line mb-10 block" />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-px bg-anthracite-light">
            {popularRoutes.map((r) => (
              <a key={r.slug} href={localizedHref(locale, `/routes/${r.slug}`)} className="bg-anthracite-mid p-8 hover:bg-anthracite transition-colors group block">
                <p className="font-body font-light text-[10px] tracking-[0.2em] uppercase mb-3" style={{ color: 'var(--copper)' }}>
                  {r.fromLabel} → {r.toLabel}
                </p>
                <p className="font-display font-light text-[28px] text-offwhite mb-1">{r.toLabel}</p>
                <div className="flex items-center justify-between mt-4">
                  <span className="font-body font-light text-[11px] text-warmgrey tracking-wide">{r.distanceKm} km</span>
                  <span className="font-body font-light text-[11px] tracking-wide" style={{ color: 'var(--copper-light)' }}>{`From €${r.eClassEur}`}</span>
                </div>
              </a>
            ))}
          </div>
          <div className="mt-8">
            <a href={localizedHref(locale, '/routes')} className="font-body font-light text-[11px] tracking-[0.18em] uppercase hover:text-offwhite transition-colors" style={{ color: 'var(--copper)' }}>
              {content.viewAllRoutesText}
            </a>
          </div>
        </div>
      </section>

      <Divider />

      {/* Features */}
      <section className="bg-anthracite py-16 md:py-24">
        <div className="max-w-7xl mx-auto px-6 md:px-12">
          <p className="label mb-6">{content.featuresHeading}</p>
          <span className="copper-line mb-10 block" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
            {features.map((f) => (
              <div key={f.title} className="border border-anthracite-light p-8">
                <span className="copper-line mb-6 block" />
                <h2 className="font-display font-light text-[22px] text-offwhite mb-3">{f.title}</h2>
                <p className="body-text text-[13px]" style={{ lineHeight: '1.9' }}>{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Divider />

      {/* Editorial — service depth */}
      <section className="bg-anthracite py-16 md:py-24">
        <div className="max-w-7xl mx-auto px-6 md:px-12">
          <p className="label mb-6">{content.editorialHeading}</p>
          <span className="copper-line mb-10 block" />
          <div className="max-w-3xl flex flex-col gap-6">
            {editorial.map((para, i) => (
              <p key={i} className="body-text text-[13px]" style={{ lineHeight: '1.9' }}>{para}</p>
            ))}
          </div>
        </div>
      </section>

      <Divider />

      {/* vs train comparison */}
      <section className="bg-anthracite-mid py-16 md:py-20">
        <div className="max-w-7xl mx-auto px-6 md:px-12">
          <p className="label mb-6">{content.vsTrainHeading}</p>
          <span className="copper-line mb-10 block" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
            <div className="border border-anthracite-light p-8">
              <h2 className="font-display font-light text-[24px] text-offwhite mb-6">{content.vsTrain.prestigo.heading}</h2>
              <ul className="flex flex-col gap-3">
                {content.vsTrain.prestigo.items.map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <span className="mt-[6px] w-1 h-1 rounded-full flex-shrink-0" style={{ background: 'var(--copper)' }} />
                    <span className="font-body font-light text-[12px] text-warmgrey tracking-wide">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="border border-anthracite-light p-8 opacity-60">
              <h2 className="font-display font-light text-[24px] text-offwhite mb-6">{content.vsTrain.trainBus.heading}</h2>
              <ul className="flex flex-col gap-3">
                {content.vsTrain.trainBus.items.map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <span className="mt-[6px] w-1 h-1 rounded-full flex-shrink-0" style={{ background: 'var(--warmgrey)' }} />
                    <span className="font-body font-light text-[12px] text-warmgrey tracking-wide">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <Divider />

      {/* CTA */}
      <section className="bg-anthracite py-20">
        <div className="max-w-7xl mx-auto px-6 md:px-12 text-center">
          <p className="label mb-6">{content.cta.label}</p>
          <span className="copper-line mb-8 block mx-auto" />
          <h2 className="display text-[32px] md:text-[42px] mb-4">
            {content.cta.headingLine1} <br />
            <span className="display-italic">{content.cta.headingItalic}</span>
          </h2>
          <div className="mt-10 flex flex-wrap justify-center gap-4">
            <a href={localizedHref(locale, '/routes')} className="btn-primary">{content.cta.ctaPrimary}</a>
            <a href={localizedHref(locale, '/book')} className="btn-secondary">{content.cta.ctaSecondary}</a>
          </div>
        </div>
      </section>

      <Testimonials />
      <Footer />
    </main>
  )
}
