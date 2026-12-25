

export declare const MEDIA_HUB_ROOT: string


export declare const LLM_BASE_URL: string
export declare const LLM_MODEL: string

export declare const LLM_KEY_PATH: string



export declare function listAccounts(root?: string): Array<{
  platform: string
  key: string
  script: string
  nickname: string
  note?: string
}>


export declare function accountFromRel(rel: string): string | null

export declare function pendingDirFor(account: string): string

export declare function scheduledDirFor(account: string, month: string): string




export declare function notePublishedAt(noteId: string): string


export declare function safeNoteName(title: string): string

export declare function downloadImage(imageUrl: string, noteId: string, root?: string): Promise<string>


export declare function downloadSourceImages(
  imageUrls: string[],
  noteId: string,
  root?: string,
): Promise<{ dir: string; count: number }>

export declare function writeNoteMd(
  data: Record<string, unknown>,
  url: string,
  imagePath: string,
  root?: string,
): { file: string; rel: string; keptAnalysis: boolean }

export declare function handleCollect(payload: Record<string, unknown>): Promise<{
  ok: boolean
  file: string
  image: string
  sourceImages: { dir: string; count: number }
  keptAnalysis: boolean
}>




export declare function loadAiContext(root?: string, options?: {
  task?: 'create' | 'teardown' | 'review'
  form?: 'image' | 'video' | 'both'
  includePositioning?: boolean
}): string


export declare function guardNotArchive(rel: string): void




export declare function publishMusic(root?: string): { query: string; title: string; author: string } | null


export declare const PUBLISH_TITLE_LIMIT: Record<string, number>


export declare const PUBLISH_TAGS_PUSHED: Record<string, boolean>


export declare const PUBLISH_MUSIC: Record<string, boolean>


export declare function buildPublishPayload(
  rel: string,
  root?: string,
  account?: string,
): { payload: Record<string, any>; warnings: string[] }

export declare function draftVideoOf(rel: string, root?: string): { videoAbs: string; coverAbs: string } | null
export declare function videoDraftScriptOf(platform: string, root?: string): string
export declare const prepareVideoPublish: typeof prepareXhsPublish
export declare const buildVideoPublishPayload: typeof buildPublishPayload


export declare function prepareXhsPublish(
  rel: string,
  root?: string,
  account?: string,
): {
  title: string
  lines: number
  tags: number
  coverAbs: string
  images: number
  music: string
  product: string
  weapp: string
}


export declare function buildPublishPreview(
  rel: string,
  root?: string,
  account?: string,
): {
  platform: string
  account: string
  title: string
  titleChars: number
  titleLimit: number
  titlePushed: boolean
  body: string
  bodyChars: number
  tags: string[]
  tagsPushed: boolean
  images: { url: string; exists: boolean }[]
  music: { query: string; title: string; author: string } | null
  weapp: string
  warnings: string[]
}

export declare function markDraftPushed(
  rel: string,
  platform: string,
  root?: string,
): { ok: boolean; error?: string }

export declare function markPublished(
  rel: string,
  account: string,
  root?: string,
): { ok: boolean; error?: string }



export declare function safeTitleName(title: string): string


export declare function declaredCardTemplate(md: string): string


export declare function readCardSidecar(
  mdRel: string,
  root?: string,
): {
  slug: string
  title: string
  
  jsonRel: string
  
  data: Record<string, any>
  
  declaredTemplate: string
  pageCount: number
  video: string
  
  videoUrl: string
  images: string[]
  urls: string[]
} | null


export declare const CARD_DIR_REL: string


export declare function writeCardJson(
  jsonRel: string,
  data: Record<string, any>,
  root?: string,
): { ok: true; rel: string; changedPages: number[] }

export declare function writeDraftMd(
  spec: { title: string; fromKind?: string; from?: string; account: string },
  root?: string,
): { file: string; rel: string }

export declare function deleteDraftMd(rel: string, root?: string): { ok: boolean }


export declare function deleteTopicDrafts(
  key: string,
  topicRel?: string,
  root?: string,
): { ok: boolean; count: number; files: string[]; archived: string }

export declare function scheduleNote(rel: string, date: string, root?: string): { ok: boolean; rel: string }




export declare function topicTitleName(title: string): string

export declare function writeTopicMd(
  spec: { title: string; fromKind?: string; from?: string; sourceRel?: string; judge?: string; basis?: string; product?: string; queued?: boolean },
  root?: string,
): { file: string; rel: string }


export declare function promoteTopic(
  rel: string,
  platforms?: string | string[],
  root?: string,
): {
  ok: boolean
  rel: string
  platforms: string[]
  drafts: Array<{ platform: string; rel: string; skipped?: string }>
}

export declare function markTopicConverted(rel: string, root?: string): { ok: boolean; already?: boolean }


export declare function markSaved(rel: string, on?: boolean, root?: string): { ok: boolean; already?: boolean }


export declare function archiveTopicMd(rel: string, root?: string): { ok: boolean; archived: string }


export declare function archiveNoteMd(rel: string, root?: string): { ok: boolean; archived: string }
