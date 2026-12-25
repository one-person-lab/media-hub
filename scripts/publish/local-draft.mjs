import { spawn } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { temporaryPublishParams } from './draft-params.mjs'
import { egoResult } from '../error-catalog.mjs'
import { publishError } from './safety.mjs'
import { videoDraftScriptOf } from '../collect-note-core.mjs'
import { nodeExecutable, nodeEnv } from '../desktop/node-runtime.mjs'

const adapters = {
  小红书: 'publish-xhs.mjs',
  抖音: 'publish-douyin.mjs',
  公众号: 'publish-mp.mjs',
  快手: 'publish-ks.mjs',
  视频号: 'publish-sph.mjs',
}

export function localDraftScript(root, account, video) {
  const name = video ? 'publish/video-draft.mjs' : adapters[account.platform]
  const configured = video ? videoDraftScriptOf(account.platform, root) : account.script
  const expected = name && join(root, 'scripts', name)
  const code = video ? 'video_draft_manual' : 'account_unregistered'
  if (!expected || !configured || resolve(root, configured) !== expected) throw publishError(code)
  try {
    if (realpathSync(expected) !== join(realpathSync(root), 'scripts', name)) throw publishError(code)
  } catch {
    throw publishError(code)
  }
  return expected
}

function parseStageLine(line) {
  const explicit = line.match(/\[stage\]\s*(.+)/)
  if (explicit) return explicit[1].trim()
  if (/编辑页到位:\s*true|首页到位:\s*true/.test(line)) return '填写内容中'
  const up = line.match(/图片上传:\s*(\d+\/\d+)/)
  if (up) return `图片已传 ${up[1]}`
  if (/保存草稿|保存为草稿|暂存离开/.test(line)) return '保存草稿中'
  return ''
}

export async function saveLocalDraft({ root, workspace = root, egoBin, script, payload, replaceExistingDraft, signal, onStage }) {
  signal.throwIfAborted()
  const source = readFileSync(script, 'utf8')
  const params = temporaryPublishParams(payload)
  const useEmbedded = !!process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL && process.env.MEDIA_HUB_FORCE_EGO !== '1'
  try {
    const env = {
      MEDIA_HUB_ROOT: root,
      MEDIA_HUB_USER_WORKSPACE: workspace,
      MEDIA_HUB_NODE: process.env.MEDIA_HUB_NODE || nodeExecutable,
      MEDIA_HUB_PUBLISH_JSON: params.path,
      MEDIA_HUB_REPLACE_VIDEO_DRAFT: replaceExistingDraft ? '1' : '',
      PATH: process.env.PATH || '',
      EGO_TASK: process.env.MEDIA_HUB_TASK || '',
    }
    if (useEmbedded) {
      const shimUrl = pathToFileURL(join(root, 'scripts', 'embedded-browser-shim.mjs')).href
      const childEnv = nodeEnv({ ...process.env, ...env })
      return await new Promise((done, fail) => {
        const child = spawn(nodeExecutable, ['--import', shimUrl, script], {
          stdio: ['ignore', 'pipe', 'pipe'],
          cwd: root,
          windowsHide: true,
          env: childEnv,
        })
        let output = ''
        let spawnErr = null
        const cancel = () => child.kill('SIGKILL')
        signal.addEventListener('abort', cancel, { once: true })
        const receive = (chunk) => {
          const text = String(chunk)
          output = (output + text).slice(-32768)
          if (onStage) {
            for (const line of text.split(/\r?\n/)) {
              const s = parseStageLine(line)
              if (s) onStage(s)
            }
          }
        }
        child.stdout.on('data', receive)
        child.stderr.on('data', receive)
        child.on('error', (error) => { spawnErr = error })
        child.on('close', (code) => {
          signal.removeEventListener('abort', cancel)
          if (signal.aborted) return fail(signal.reason)
          const result = egoResult(output)
          if (!result?.ok) console.error(`[push:fail] ${script} code=${code}\n${output.slice(-800)}`)
          if (result?.ok && (code !== 0 || spawnErr)) return fail(publishError('draft_save_unconfirmed'))
          done(result)
        })
      })
    }
    const init = `process.chdir(${JSON.stringify(root)});Object.assign(process.env,${JSON.stringify(env)});\n`
    return await new Promise((done, fail) => {
      const child = spawn(egoBin, ['nodejs'], { stdio: ['pipe', 'pipe', 'pipe'], cwd: root })
      let output = ''
      let inputError = null
      const cancel = () => child.kill('SIGKILL')
      signal.addEventListener('abort', cancel, { once: true })
      const receive = (chunk) => { output = (output + chunk).slice(-32768) }
      child.stdout.on('data', receive)
      child.stderr.on('data', receive)
      child.stdin.on('error', (error) => { inputError = error })
      child.on('error', (error) => { inputError = error })
      child.on('close', (code) => {
        signal.removeEventListener('abort', cancel)
        if (signal.aborted) return fail(signal.reason)
        if (inputError?.code === 'ENOENT') return fail(publishError('browser_missing'))
        const result = egoResult(output)
        if (result?.ok && (code !== 0 || inputError)) return fail(publishError('draft_save_unconfirmed'))
        done(result)
      })
      child.stdin.end(init + source)
    })
  } finally {
    params.clear()
  }
}
