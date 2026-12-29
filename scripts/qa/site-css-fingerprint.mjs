#!/usr/bin/env node
// Prints "<sha256> <bytes>" of the site's compiled CSS (app/globals.css through Tailwind).
// Used by driver-app-site-check.sh: the number must not change when apps/driver is added.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = process.cwd()
const require = createRequire(path.join(root, 'package.json'))
const postcss = require('postcss')
const tailwind = require('@tailwindcss/postcss')

const from = path.join(root, 'app', 'globals.css')
const result = await postcss([tailwind({ base: root, optimize: false })]).process(readFileSync(from, 'utf8'), { from })
const css = result.css
process.stdout.write(`${createHash('sha256').update(css).digest('hex')} ${Buffer.byteLength(css)}\n`)
