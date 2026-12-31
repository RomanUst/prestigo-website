// The one look of the app (D-04): the light values of the web cabinet.

export const color = {
  ground: '#EFE8DA',
  card: '#F7F4EF',
  text: '#16202A',
  muted: '#4F5B64',
  line: '#D6CAB4',
  strongLine: '#857A60',
  main: '#7A5A28',
  onMain: '#F7F4EF',
  link: '#6F5224',
  veil: 'rgba(22, 32, 42, 0.45)',
}

export const tone = {
  ok: { ground: '#D9E8D3', text: '#1F5130' },
  info: { ground: '#D6E3EE', text: '#1F4F78' },
  warn: { ground: '#F6E1B8', text: '#7A4A05' },
  danger: { ground: '#F2D4CE', text: '#8F2418' },
  neutral: { ground: '#E0DAC9', text: '#4A4F55' },
}
export type Tone = keyof typeof tone

/** Every text colour with every ground it stands on. A test holds each pair to a contrast of 4.5. */
export const textPairs: [text: string, ground: string][] = [
  [color.text, color.ground],
  [color.text, color.card],
  [color.muted, color.ground],
  [color.muted, color.card],
  [color.link, color.ground],
  [color.link, color.card],
  [color.onMain, color.main],
  [tone.danger.text, color.ground],
  [tone.danger.text, color.card],
  ...Object.values(tone).map((pair): [string, string] => [pair.text, pair.ground]),
]

export const space = { xs: 4, s: 8, m: 16, l: 24, xl: 32, xxl: 48 }
export const radius = { button: 8, card: 12 }
export const TARGET = 48
export const TRIP_TARGET = 56

export const type = {
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  strong: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  heading: { fontSize: 20, lineHeight: 28, fontWeight: '600' },
  display: { fontSize: 28, lineHeight: 38, fontWeight: '600' },
} as const
export type TypeName = keyof typeof type
