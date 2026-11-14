/**
 * server-core.mjs 的类型声明（该文件为 JS，vite.config.ts 的 vue-tsc 检查需要类型入口）。
 * ⚠️ 签名以 scripts/server-core.mjs 为准，改 JS 侧导出时必须同步这里。
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

export interface WorkbenchLogger {
  info: (msg: string) => void
}

export interface WorkbenchApi {
  /** 中间件形态入口：未命中 /__xxx 路由时交给 next */
  handle: (req: IncomingMessage, res: ServerResponse, next?: () => void) => void
  /** 触发一次 gen:data 防抖重建 */
  refresh: () => void
}

export declare function createApiHandler(opts: {
  logger: WorkbenchLogger
  /** 创作委托的运行时：端口定了才建得起来，所以给的是现取而不是实例（没接上时回 null） */
  getDelegate?: () => unknown
}): WorkbenchApi

/** 监听 content/ config/ metrics/ 变动（fs.watch，不吃 .gitignore）；返回收监听的清理函数 */
export declare function watchDataDirs(onChange: () => void, logger?: WorkbenchLogger): () => void

/** generated.json 缺失时同步补跑一次 gen:data（serve/Electron 冷启动兜底） */
export declare function ensureGeneratedData(logger: WorkbenchLogger): void

/** 登记当前这一趟服务在哪（端口、pid、通行证）到 metrics/server.json：开发态与 serve 都写这一份 */
export declare function writeEndpointFile(port: number, logger?: WorkbenchLogger): void

/** WORKBENCH_REMOTE=1 那份只有数据快照、没有本机浏览器桥：排班与创作委托运行时都不该挂 */
export declare function isRemoteMode(): boolean
