import fs from 'node:fs'
import path from 'node:path'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { hasLocale } from 'next-intl'
import { getTranslations, setRequestLocale } from 'next-intl/server'

import Nav from '@/components/Nav'
import Footer from '@/components/Footer'
import Testimonials from '@/components/Testimonials'
import ArticleByline from '@/components/ArticleByline'
import { getAllPosts, resolveLocalizedMdx, blogCanonical, type BlogPost } from '@/lib/blog'
import { buildBlogPostingJsonLd } from '@/lib/blog-jsonld'
import { getAlternates, toAbsoluteUrl } from '@/lib/seo'
import { localizedHref } from '@/lib/localized-href'
import { blogCategoryKey } from '@/lib/blog-categories'
import { getNotFoundMetadata } from '@/lib/site-metadata'
import { locales } from '@/i18n/locales'

export const dynamic = 'force-static'
// ISR: daily safety net, like the route pages; admin price writes revalidate the layout on demand.
export const revalidate = 86400
// Untranslated {locale, slug} combinations (no localized MDX yet, all of
// them until Phase 72/73 land) render on-demand via the EN fallback below
// rather than 404 — RESEARCH.md Open Question 2.
export const dynamicParams = true

/**
 * MDX-only generateStaticParams, sourced from content/blog/en/ — the
 * localized files that actually exist today (EN only, Phase 71 does no
 * translation). JSX article slugs MUST NOT appear here (ART-02). Phase 54
 * invariant — preserved.
 */
export function generateStaticParams(): Array<{ slug: string }> {
  const contentDir = path.join(process.cwd(), 'content', 'blog', 'en')
  if (!fs.existsSync(contentDir)) return []
  return fs
    .readdirSync(contentDir)
    .filter((f) => f.endsWith('.mdx'))
    .map((f) => ({ slug: f.replace(/\.mdx$/, '') }))
}

function findMdxPost(slug: string, dir: string): BlogPost | undefined {
  return getAllPosts(dir).find((p) => p.slug === slug && p.source === 'mdx')
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; locale: string }>
}): Promise<Metadata> {
  // CR-01: locale comes from the route's own dynamic segment (`params`),
  // not a bare `getLocale()` call — this page is `force-static`, and a
  // bare getLocale() on a force-static route was the Phase-73 EN-leak bug.
  const { slug, locale } = await params
  const resolved = resolveLocalizedMdx(slug, locale)
  const post = resolved ? findMdxPost(slug, resolved.dir) : undefined
  // 75-33 (WR-01): an unknown slug gets the localized, absolute, noindex 404
  // metadata. Only the validated locale reaches the helper — never the slug.
  if (!resolved || !post) {
    return hasLocale(locales, locale) ? await getNotFoundMetadata(locale) : {}
  }
  // canonical → EN for an untranslated localized path (D-07); self-refs the
  // current locale's own URL for a genuinely localized post (CR-01).
  // getAlternates' own D-07 fs-probe (content: { kind: 'blog', key: slug })
  // sources the languages cluster — only locales with a genuine
  // content/blog/<locale>/<slug>.mdx join it.
  const canonical = blogCanonical(slug, resolved.isFallback, locale)
  const { languages } = getAlternates(`/blog/${slug}`, {
    indexable: true,
    content: { kind: 'blog', key: slug },
  })
  return {
    title: { absolute: `${post.title} — Prestigo` },
    description: post.description,
    alternates: { canonical, languages },
    openGraph: {
      title: post.title,
      description: post.description,
      url: toAbsoluteUrl(canonical),
      images: [
        {
          url: `https://rideprestigo.com${post.coverImage}`,
          width: 1200,
          height: 630,
        },
      ],
    },
  }
}

export default async function BlogArticlePage({
  params,
}: {
  params: Promise<{ slug: string; locale: string }>
}) {
  // 75-28 / CR-01: locale comes from the route's own dynamic segment (as in
  // generateMetadata above), never a bare request-scoped lookup on this
  // force-static route — it is also threaded into ArticleByline.
  const { slug, locale } = await params
  // 75-33 (WR-05): next-intl requires setRequestLocale per page — pin it here
  // so locale-prefixed MDX Links never depend on the layout rendering first.
  setRequestLocale(locale)

  // Allowlist preserved from Phase 54 scaffold — defence in depth even
  // with dynamicParams=true. Path-traversal safe.
  if (!/^[a-z0-9-]+$/.test(slug)) {
    notFound()
  }

  const resolved = resolveLocalizedMdx(slug, locale)
  if (!resolved) {
    notFound()
  }

  const post = findMdxPost(slug, resolved.dir)
  if (!post) {
    notFound()
  }

  const tCta = await getTranslations({ locale, namespace: 'BlogPost.cta' })
  // 75-28: hero category label — EN frontmatter value mapped to the
  // localized BlogCategories label (raw value if unmapped).
  const tCategory = await getTranslations({ locale, namespace: 'BlogCategories' })
  const categoryKey = blogCategoryKey(post.category)
  const categoryLabel = categoryKey ? tCategory(categoryKey) : post.category

  // Relative path is mandatory — webpack/Turbopack cannot resolve @/ in
  // dynamic import template strings. See RESEARCH.md Pitfall 3. resolved.dir
  // is constrained to a validated locale or the literal 'en' by
  // resolveLocalizedMdx (T-71-BLOG-01) before it ever reaches this import.
  let Post: React.ComponentType
  try {
    const mod = await import(`../../../../content/blog/${resolved.dir}/${slug}.mdx`)
    Post = mod.default
  } catch {
    notFound()
  }

  const jsonLd = buildBlogPostingJsonLd(post)

  function safeJsonLd(obj: unknown): string {
    return JSON.stringify(obj).replace(/<\/script>/gi, '<\\/script>')
  }

  return (
    <>
      <Nav />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <main id="main-content">
        {/* Hero */}
        <section className="bg-anthracite pt-32 pb-12 md:pt-40 md:pb-16 border-b border-anthracite-light">
          <div className="max-w-3xl mx-auto px-6 md:px-12">
            <p className="label" style={{ color: 'var(--copper-light)' }}>
              {categoryLabel}
            </p>
            <div className="copper-line my-6" />
            <h1 className="font-display font-light text-[40px] md:text-[56px] text-offwhite leading-[1.1]">
              {post.title}
            </h1>
            <p className="body-text mt-6">{post.description}</p>
            <div className="mt-8">
              <ArticleByline
                locale={locale}
                authorSlug={post.author}
                datePublished={post.date}
                dateModified={post.dateModified}
              />
            </div>
          </div>
        </section>

        {/* Hero image */}
        <section className="bg-anthracite">
          <div className="max-w-4xl mx-auto">
            <img
              src={post.coverImage}
              alt={post.title}
              width={1200}
              height={675}
              className="w-full aspect-[16/9] object-cover"
              loading="eager"
              decoding="async"
            />
          </div>
        </section>

        {/* MDX body */}
        <article className="bg-anthracite py-16 md:py-24">
          <div className="max-w-3xl mx-auto px-6 md:px-12">
            <Post />
          </div>
        </article>

        {/* Bottom CTA */}
        <section className="bg-anthracite py-20 border-t border-anthracite-light">
          <div className="max-w-3xl mx-auto px-6 md:px-12 text-center">
            <h2 className="font-display font-light text-[28px] md:text-[36px] text-offwhite leading-[1.15]">
              {tCta('headingLine1')}{' '}
              <span className="italic" style={{ color: 'var(--copper-pale)' }}>
                {tCta('headingItalic')}
              </span>
            </h2>
            <p className="body-text mt-5 mb-8">
              {tCta('body')}
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <a href={localizedHref(locale, '/book')} className="btn-primary">
                {tCta('primaryButton')}
              </a>
              <a href={localizedHref(locale, '/services/airport-transfer')} className="btn-ghost">
                {tCta('secondaryButton')}
              </a>
            </div>
          </div>
        </section>
      </main>
      <Testimonials />
      <Footer />
    </>
  )
}
