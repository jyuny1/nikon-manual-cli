export interface TocEntry {
  slug: string;
  title: string;
  titleEn?: string;
  settingCode?: string;
  category: string;
  url: string;
  tocOrder: number;
}

export interface SectionAnchor {
  id: string;
  level: number;
  heading: string;
  markdown: string;
}

export interface NoteEntry {
  kind: "note" | "caution" | "restriction";
  text: string;
  sectionHeading?: string;
  sectionId?: string;
}

export interface CrossLink {
  slug: string;
  text: string;
  anchor?: string;
}

export interface ManualPage {
  slug: string;
  title: string;
  titleEn: string;
  settingCode: string;
  category: string;
  breadcrumbs: string[];
  url: string;
  markdown: string;
  plainText: string;
  sections: SectionAnchor[];
  notes: NoteEntry[];
  images: string[];
  links: CrossLink[];
  etag: string;
  lastModified: string;
  tocOrder: number;
  updatedAt: string;
}

export interface SearchResult {
  slug: string;
  title: string;
  titleEn: string;
  settingCode: string;
  category: string;
  url: string;
  snippet: string;
  score: number;
  matchedBy: string;
}

export interface NoteSearchResult {
  slug: string;
  title: string;
  titleEn: string;
  settingCode: string;
  category: string;
  url: string;
  kind: "note" | "caution" | "restriction";
  text: string;
  sectionHeading?: string;
  sectionId?: string;
}

export interface SyncProgress {
  phase: "index" | "page" | "done";
  current: number;
  total: number;
  slug?: string;
  status?: "fetched" | "not-modified" | "failed";
}

export interface SyncOptions {
  model: string;
  lang: string;
  dbPath?: string;
  force?: boolean;
  limit?: number;
  delayMs?: number;
  concurrency?: number;
  onProgress?: (progress: SyncProgress) => void;
  fetchFn?: typeof fetch;
}

export interface SyncStats {
  model: string;
  lang: string;
  dbPath: string;
  firmwareVersion: string;
  totalEntries: number;
  fetched: number;
  skippedNotModified: number;
  failed: number;
  durationMs: number;
  errors: Array<{ slug: string; error: string }>;
}

export interface ManualStatus {
  model: string;
  lang: string;
  dbPath: string;
  exists: boolean;
  firmwareVersion: string;
  pageCount: number;
  lastSyncedAt: string | null;
  categories: Record<string, number>;
}
