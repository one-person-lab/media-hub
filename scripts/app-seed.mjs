#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { copyRuntimeDependencies } from './desktop/dependencies.mjs'


const keep = (rel) => (p) => {
  const sub = p.slice(rel.length + 1)
  return !sub.startsWith('tmp') && !sub.endsWith('.test.mjs')
}

export function buildSeed({ root, seed, platform, arch, version, official = false }) {
  mkdirSync(seed, { recursive: true })
  cpSync(join(root, 'scripts'), join(seed, 'scripts'), { recursive: true, filter: keep(join(root, 'scripts')) })

  mkdirSync(join(seed, 'dist'), { recursive: true })
  
  for (const f of ['index.html', 'assets', 'favicon.svg', 'icons.svg']) {
    cpSync(join(root, 'dist', f), join(seed, 'dist', f), { recursive: true })
  }
  mkdirSync(join(seed, 'public'), { recursive: true })
  for (const f of ['favicon.svg', 'icons.svg']) cpSync(join(root, 'public', f), join(seed, 'public', f))
  for (const d of ['agents', 'cards/_templates', 'videos/templates', 'covers/_canva']) {
    if (existsSync(join(root, 'public', d))) {
      cpSync(join(root, 'public', d), join(seed, 'public', d), { recursive: true })
    }
  }

  mkdirSync(join(seed, 'config'), { recursive: true })
  for (const f of [
    'platforms.json', 'capabilities.json', 'publish-music.json', 'auto-run.json',
    'card-layouts.json', 'card-packs.json', 'card-platforms.json', 'card-styles.json',
    'card-templates.json', 'card-themes.json', 'playbooks.json',
    'video-cover-templates.json', 'video-structures.json', 'video-templates.json',
  ]) {
    if (existsSync(join(root, 'config', f))) cpSync(join(root, 'config', f), join(seed, 'config', f))
  }
  
  cpSync(join(root, 'config', 'promotion-target.mjs'), join(seed, 'config', 'promotion-target.mjs'))
  mkdirSync(join(seed, 'config', 'targets'), { recursive: true })
  cpSync(join(root, 'config', 'targets', 'example.mjs'), join(seed, 'config', 'targets', 'example.mjs'))
  writeFileSync(join(seed, 'config', 'active-target.mjs'), "export { default as activeTarget } from './targets/example.mjs'\n")
  writeFileSync(join(seed, 'config', 'accounts.json'), '[]\n')
  for (const [from, to] of [['config.viral.example.json', 'viral.json'], ['config.benchmarks.example.json', 'benchmarks.json'], ['config.goals.example.json', 'goals.json']]) {
    if (existsSync(join(root, 'templates', from))) cpSync(join(root, 'templates', from), join(seed, 'config', to))
  }
  if (existsSync(join(root, 'config', 'favorites.example.json'))) cpSync(join(root, 'config', 'favorites.example.json'), join(seed, 'config', 'favorites.json'))
  writeFileSync(join(seed, 'config', 'products.json'), `${JSON.stringify({ products: ['你的产品'] }, null, 2)}\n`)
  cpSync(join(root, 'package.json'), join(seed, 'package.json'))
  copyRuntimeDependencies(root, seed)
  if (existsSync(join(root, 'extension'))) {
    cpSync(join(root, 'extension'), join(seed, 'extension'), { recursive: true })
  }
  if (existsSync(join(root, 'templates'))) {
    cpSync(join(root, 'templates'), join(seed, 'templates'), { recursive: true })
  }
  if (existsSync(join(root, '.agents', 'skills'))) {
    cpSync(join(root, '.agents', 'skills'), join(seed, '.agents', 'skills'), { recursive: true, dereference: true })
  }
  
  
  writeFileSync(join(seed, 'build.json'), JSON.stringify({ version, builtAt: new Date().toISOString(), ...(official ? { official: true } : {}) }, null, 1) + '\n')

  if (platform !== 'win32' && existsSync(join(root, 'bin', `darwin-${arch}`))) {
    cpSync(join(root, 'bin', `darwin-${arch}`), join(seed, 'bin', `darwin-${arch}`), { recursive: true })
  }
  for (const d of ['content/Projects', 'content/Inbox', 'content/Archive', 'content/Resources', 'metrics', 'forge/knowledge-base/Knowledge/产品/产品规划', 'forge/knowledge-base/Knowledge/产品/产品文档', 'forge/knowledge-base/Knowledge/产品/创作体系']) {
    mkdirSync(join(seed, d), { recursive: true })
  }
  return seed
}
