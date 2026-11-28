/**
 * searchClassifier.ts — TypeScript interface & wrapper for searchClassifier.js
 */
import {
  classifySearchIntent as classifyCore,
  shouldAutoWebSearch as shouldSearchCore,
  wantsWebImages as wantsImagesCore,
  extractUrlsFromPrompt as extractUrlsCore,
  buildCleanSearchQuery as buildQueryCore
} from './searchClassifier.js';

export interface SearchIntent {
  shouldSearch: boolean;
  wantsImages: boolean;
  urls: string[];
  reason: string;
  query: string;
}

export interface SearchClassifierOptions {
  enableWebSearch?: boolean;
  webSearch?: boolean;
  hasAttachments?: boolean;
  isCoding?: boolean;
}

export function classifySearchIntent(prompt: string = '', options: SearchClassifierOptions = {}): SearchIntent {
  return classifyCore(prompt, options);
}

export function shouldAutoWebSearch(prompt: string = '', options: SearchClassifierOptions = {}): boolean {
  return shouldSearchCore(prompt, options);
}

export function wantsWebImages(prompt: string = ''): boolean {
  return wantsImagesCore(prompt);
}

export function extractUrlsFromPrompt(prompt: string = ''): string[] {
  return extractUrlsCore(prompt);
}

export function buildCleanSearchQuery(prompt: string = '', urls: string[] = []): string {
  return buildQueryCore(prompt, urls);
}

export default {
  classifySearchIntent,
  shouldAutoWebSearch,
  wantsWebImages,
  extractUrlsFromPrompt,
  buildCleanSearchQuery
};
