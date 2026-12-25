#!/usr/bin/env node

import { join } from 'node:path'
import { markBuildInfo } from './build-info-core.mjs'

const ROOT = join(import.meta.dirname, '..')
const info = markBuildInfo(ROOT)
console.log(`[build-info] ${info.version} · ${info.git || '（无 git）'} · ${info.builtAt}`)
