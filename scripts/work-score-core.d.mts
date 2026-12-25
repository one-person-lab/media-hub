export interface ScoreMetrics {
  views?: number | null
  likes?: number | null
  collects?: number | null
  comments?: number | null
  shares?: number | null
  follows?: number | null
}

export interface Baseline {
  sampleCount: number
  views: number | null
  interact: number | null
  collect: number | null
  follow: number | null
  share: number | null
}

export interface DataScore {
  point: number
  weight: number
  missing: string[]
  baselineSamples: number
  note: string
}

export const A_FULL: number
export const B_FULL: number
export const RUBRIC_VERSION: string

export function buildBaseline(rows: { metrics?: ScoreMetrics | null; date?: string | null }[]): Baseline | null
export function scoreData(metrics?: ScoreMetrics | null, base?: Baseline | null): DataScore | null
export function scorePercent(segment: { point?: number | null; weight?: number | null } | null): number | null
export function patternOf(
  metrics?: ScoreMetrics | null,
  base?: Baseline | null,
): { key: string; label: string }[]

export interface Prediction {
  score: number | null
  motive: string
  committedAt: string
  fingerprint: string
}
export interface PredictionFields {
  score?: number | null
  motive?: string
  committedAt: string
  contentHash?: string
}
export function readerText(article: Record<string, unknown>): string
export function contentHashOf(article: Record<string, unknown>): Promise<string>
export function predictionSection(fields: PredictionFields): string
export function commitPrediction(md: string, fields: PredictionFields): { md: string; committed: boolean }
export function readPrediction(md?: string): Prediction | null