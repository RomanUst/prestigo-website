import type { Metadata } from 'next'

export const revalidate = 86400

import { getTranslations, setRequestLocale } from 'next-intl/server'
import { getCachedAggregateRating } from '@/lib/google-reviews'
import { GOOGLE_MAPS_URL } from '@/lib/google-maps-url'
import { getPricingConfig } from '@/lib/pricing-config'
import { getAllRoutes } from '@/lib/route-prices'
import { AIRPORT_FALLBACK, HOURLY_FALLBACK } from '@/lib/price-fallbacks'
import { getPageContent } from '@/lib/page-content'
import { getAlternates, toAbsoluteUrl } from '@/lib/seo'
import { BCP47_TAG, type AppLocale } from '@/i18n/locales'
import {
  AREA_SERVED,
  BUSINESS_TYPES,
  LIMOUSINE_ADDITIONAL_TYPE,
  SERVICE_AREA_ADDRESS,
  businessOfferCatalog,
  FLEET_VEHICLE_IDS,
  type BusinessCatalogPrices,
} from '@/lib/jsonld'
import { BUSINESS_PHONE_E164, BUSINESS_PHONE_SCHEMA_HYPHEN, TRIPADVISOR_URL, TRUSTPILOT_URL } from '@/lib/contact-channels'
import Nav from '@/components/Nav'
import Hero from '@/components/Hero'
import FeatureStrip from '@/components/FeatureStrip'
import BookingSection from '@/components/BookingSection'
import HowItWorks from '@/components/HowItWorks'
import Services from '@/components/Services'
import Fleet from '@/components/Fleet'
import Routes from '@/components/Routes'
import Testimonials from '@/components/Testimonials'
import Footer from '@/components/Footer'
import Divider from '@/components/Divider'
import { TourShowcaseSection } from '@/components/tours/TourCardGrid'
import type { TourT } from '@/components/tours/tour-t'
import { listPublishedTours, type TourCardView } from '@/lib/tours/store'

// Canonical and openGraph URL are both set to the exact form the server
// actually returns (no trailing slash, matching next.config behaviour) so
// Search Console sees a single, consistent home URL.
const HOME_URL = 'https://rideprestigo.com'

type HomeContent = {
  metadata: { title: string; description: string; ogTitle: string }
  schema: { name: string; description: string }
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  setRequestLocale(locale)
  const content = getPageContent('home', locale) as HomeContent
  const alternates = getAlternates('/', {
    indexable: true,
    content: { kind: 'page', key: 'home' },
    locale,
  })
  return {
    title: { absolute: content.metadata.title },
    description: content.metadata.description,
    alternates,
    openGraph: {
      url: toAbsoluteUrl(alternates.canonical),
      title: content.metadata.ogTitle,
      description: content.metadata.description,
      images: [
        {
          url: `${HOME_URL}/og-image.jpg`,
          width: 1200,
          height: 630,
          alt: 'PRESTIGO — premium chauffeur service in Prague',
        },
      ],
    },
  }
}


// Schema name/description are content-sourced (single source with
// generateMetadata above) — see buildLocalBusinessSchema/buildWebsiteSchema.
// inLanguage is BCP-47 of the active locale (zh -> zh-Hans), same map used by
// lib/seo.ts/lib/jsonld.ts (SEO-04, D-09) — added here, no other value touched.
function buildLocalBusinessSchema(content: HomeContent, locale: string, catalog: BusinessCatalogPrices) {
  return {
  '@context': 'https://schema.org',
  '@type': BUSINESS_TYPES,
  additionalType: LIMOUSINE_ADDITIONAL_TYPE,
  '@id': 'https://rideprestigo.com/#business',
  inLanguage: BCP47_TAG[locale as AppLocale] ?? locale,
  name: content.schema.name,
  legalName: 'chelautotrans s.r.o.',
  // IČO is the Czech company registration number, not a tax ID — expose it as
  // a typed identifier and give the actual VAT number (DIČ) via vatID.
  identifier: { '@type': 'PropertyValue', propertyID: 'IČO', value: '05650801' },
  vatID: 'CZ05650801',
  description: content.schema.description,
  url: 'https://rideprestigo.com',
  telephone: BUSINESS_PHONE_E164,
  email: 'info@rideprestigo.com',
  priceRange: '€€€',
  currenciesAccepted: 'CZK, EUR',
  paymentAccepted: 'Cash, Credit Card',
  areaServed: AREA_SERVED,
  address: SERVICE_AREA_ADDRESS,
  image: 'https://rideprestigo.com/og-image.jpg',
  logo: {
    '@type': 'ImageObject',
    url: 'https://rideprestigo.com/logo.png',
    width: 512,
    height: 512,
  },
  founder: {
    '@type': 'Person',
    '@id': 'https://rideprestigo.com/authors/roman-ustyugov#person',
    name: 'Roman Ustyugov',
    jobTitle: 'Founder & Chief Experience Officer',
    url: 'https://rideprestigo.com/authors/roman-ustyugov',
    image: 'https://rideprestigo.com/roman-ustyugov-founder.jpg',
    worksFor: { '@id': 'https://rideprestigo.com/#business' },
  },
  knowsAbout: [
    'Luxury chauffeur service',
    'Limousine service Prague',
    'Airport transfer Prague',
    'Václav Havel Airport Prague (PRG) transfers',
    'Corporate ground transportation',
    '5-star hotel partner transport',
    'Executive Mercedes-Benz fleet',
  ],
  foundingDate: '2016',
  slogan: 'The first person in Prague who is already on your side.',
  hasMap: GOOGLE_MAPS_URL,
  sameAs: [
    GOOGLE_MAPS_URL,
    'https://www.instagram.com/rideprestigo/',
    'https://www.facebook.com/profile.php?id=61574283117859',
    TRIPADVISOR_URL,
    TRUSTPILOT_URL,
  ],
  contactPoint: {
    '@type': 'ContactPoint',
    telephone: BUSINESS_PHONE_SCHEMA_HYPHEN,
    contactType: 'customer service',
    availableLanguage: ['English', 'Czech'],
    hoursAvailable: {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      opens: '00:00',
      closes: '23:59',
    },
  },
  hasOfferCatalog: businessOfferCatalog(catalog),
  owns: FLEET_VEHICLE_IDS.map((id) => ({ '@id': id })),
  openingHours: 'Mo-Su 00:00-23:59',
  openingHoursSpecification: [
    {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      opens: '00:00',
      closes: '23:59',
    },
  ],
  }
}

function buildWebsiteSchema(content: HomeContent) {
  return {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': 'https://rideprestigo.com/#website',
  name: content.schema.name,
  url: 'https://rideprestigo.com',
  inLanguage: 'en',
  publisher: {
    '@type': 'LocalBusiness',
    '@id': 'https://rideprestigo.com/#business',
  },
  }
}

const DEV_PRICING_FALLBACK = {
  globals: {
    airportPromoActive: false,
    airportRegularPriceEur: AIRPORT_FALLBACK.regular,
    airportPromoPriceEur: AIRPORT_FALLBACK.promo,
    airportSClassPriceEur: AIRPORT_FALLBACK.sClass,
    airportVClassPriceEur: AIRPORT_FALLBACK.vClass,
    airportFee: 0, nightCoefficient: 1, holidayCoefficient: 1,
    extraChildSeat: 0, extraLuggage: 0, holidayDates: [] as string[],
    returnDiscountPercent: 0, hourlyMinHours: 1, hourlyMaxHours: 12,
    notificationFlags: null,
  },
  hourlyRate: HOURLY_FALLBACK as Record<string, number>,
  ratePerKm: {} as Record<string, number>,
  dailyRate: {} as Record<string, number>,
  minFare: {} as Record<string, number>,
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  setRequestLocale(locale)
  const content = getPageContent('home', locale) as HomeContent
  const [aggregateRating, config, allRoutes, tours, tourT] = await Promise.all([
    getCachedAggregateRating().catch(() => null),
    getPricingConfig().catch(() => DEV_PRICING_FALLBACK),
    getAllRoutes('display_order').catch(() => [] as Awaited<ReturnType<typeof getAllRoutes>>),
    // Published day trips of this locale (Phase 93): [] on any failure, the section then renders nothing.
    listPublishedTours(locale as AppLocale).catch(() => [] as TourCardView[]),
    getTranslations({ locale, namespace: 'Tours' }) as unknown as Promise<TourT>,
  ])

  const { globals, hourlyRate } = config
  const heroPrice = globals.airportPromoActive
    ? globals.airportPromoPriceEur
    : globals.airportRegularPriceEur
  const cheapestIntercity =
    allRoutes.length > 0
      ? allRoutes.reduce((m, r) => Math.min(m, r.eClassEur), Infinity)
      : AIRPORT_FALLBACK.regular
  const hourlyFrom = hourlyRate['business'] ?? AIRPORT_FALLBACK.regular

  // Cheapest intercity fare per class; 0 means "no live price" (ROUTE_FALLBACK).
  const cheapestOf = (k: 'eClassEur' | 'sClassEur' | 'vClassEur') => {
    const v = allRoutes.map((r) => r[k]).filter((x) => x > 0)
    return v.length > 0 ? Math.min(...v) : null
  }
  const localBusinessSchema = buildLocalBusinessSchema(content, locale, {
    airport: { e: heroPrice, s: globals.airportSClassPriceEur, v: globals.airportVClassPriceEur },
    hourly: {
      e: hourlyRate['business'] ?? null,
      s: hourlyRate['first_class'] ?? null,
      v: hourlyRate['business_van'] ?? null,
    },
    intercityFrom: { e: cheapestOf('eClassEur'), s: cheapestOf('sClassEur'), v: cheapestOf('vClassEur') },
    dayTrips: tours.map((t) => ({ slug: t.slug, title: t.title, lowestPrice: t.lowestPrice })),
  })

  const websiteSchema = buildWebsiteSchema(content)

  const schema = aggregateRating
    ? {
        ...localBusinessSchema,
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: aggregateRating.ratingValue.toFixed(1),
          reviewCount: aggregateRating.reviewCount,
          bestRating: '5',
          worstRating: '1',
        },
      }
    : localBusinessSchema

  return (
    <main id="main-content">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteSchema) }}
      />
      <Nav />
      <Hero airportPrice={heroPrice} rating={aggregateRating} />
      <FeatureStrip />
      <Divider />
      <HowItWorks />
      <Divider />
      <BookingSection />
      <Divider />
      <Services airportPrice={heroPrice} hourlyFrom={hourlyFrom} cheapestIntercity={cheapestIntercity} />
      <Divider />
      <TourShowcaseSection cards={tours} locale={locale} t={tourT} />
      <Divider />
      <Fleet />
      <Divider />
      <Routes routes={allRoutes} />
      <Divider />
      <Testimonials />
      <Footer />
    </main>
  )
}
