

import type { IncomingMessage, ServerResponse } from 'node:http'

export interface WorkbenchLogger {
  info: (msg: string) => void
}

export interface WorkbenchApi {
  
  handle: (req: IncomingMessage, res: ServerResponse, next?: () => void) => void
  
  refresh: () => void
  
  localToken: () => string

  assetAllowed: (req: IncomingMessage, pathname: string) => boolean

  userPublicDir?: (req: IncomingMessage) => string | null
}

export declare function createApiHandler(opts: {
  logger: WorkbenchLogger
  
  getDelegate?: () => unknown
}): WorkbenchApi


export declare function watchDataDirs(onChange: () => void, logger?: WorkbenchLogger): () => void


export declare function ensureGeneratedData(logger: WorkbenchLogger): void


export declare function writeEndpointFile(port: number, logger?: WorkbenchLogger): { port: number; token: string }


export declare function isRemoteMode(): boolean
