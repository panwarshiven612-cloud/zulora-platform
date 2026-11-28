/**
 * webBrowser.ts — Zulora AI Live Web Browser (Typed Wrapper)
 * Uses Tavily Search + Extract API (primary) and Serper (secondary/image search).
 * All keys read server-side only via process.env — never bundled to client.
 */

import {
  tavilySearch as tavilySearchCore,
  tavilyExtract as tavilyExtractCore,
  serperSearch as serperSearchCore,
  serperImageSearch as serperImageSearchCore,
  smartBrowse as smartBrowseCore,
  formatBrowseContext as formatBrowseContextCore
} from './webBrowserCore.js';

export interface SearchResult {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  score?: number;
  publishedDate?: string;
}

export interface SearchImageResult {
  url: string;
  thumbnailUrl?: string;
  title?: string;
  source?: string;
  domain?: string;
  sourceUrl?: string;
}

export interface ExtractResult {
  url: string;
  title?: string;
  content: string;
  domain: string;
}

export interface BrowseResponse {
  answer?: string;
  results: SearchResult[];
  extracts?: ExtractResult[];
  images?: SearchImageResult[];
  citations?: string[];
  query: string;
  source: 'tavily' | 'serper' | 'fallback';
}

export interface ExtractResponse {
  extracts: ExtractResult[];
  failedUrls?: string[];
}

export interface BrowseOptions {
  includeAnswer?: boolean;
  includeImages?: boolean;
  wantsImages?: boolean;
  urls?: string[];
  maxResults?: number;
  searchDepth?: 'basic' | 'advanced';
  topic?: 'general' | 'news' | 'finance';
  signal?: AbortSignal;
}

export async function tavilySearch(query: string, options: BrowseOptions = {}): Promise<BrowseResponse> {
  return (await tavilySearchCore(query, options)) as BrowseResponse;
}

export async function tavilyExtract(urls: string[], options: { signal?: AbortSignal } = {}): Promise<ExtractResponse> {
  return (await tavilyExtractCore(urls, options)) as ExtractResponse;
}

export async function serperImageSearch(query: string, num = 6, options: { signal?: AbortSignal } = {}): Promise<SearchImageResult[]> {
  return (await serperImageSearchCore(query, num, options)) as SearchImageResult[];
}

export async function serperSearch(query: string, num = 6, options: { signal?: AbortSignal } = {}): Promise<BrowseResponse> {
  return (await serperSearchCore(query, num, options)) as BrowseResponse;
}

export async function smartBrowse(query: string, options: BrowseOptions = {}): Promise<BrowseResponse> {
  return (await smartBrowseCore(query, options)) as BrowseResponse;
}

export function formatBrowseContext(res: BrowseResponse, maxChars = 5000): string {
  return formatBrowseContextCore(res, maxChars);
}

export default {
  tavilySearch,
  tavilyExtract,
  serperSearch,
  serperImageSearch,
  smartBrowse,
  formatBrowseContext
};
