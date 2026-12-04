/**
 * agentTools.ts — JSON-Schema Tool Definitions & Iterative Agent Loop
 * =====================================================================
 * Defines structured tool schemas and an iterative plan -> call tools ->
 * inspect results -> retry on error -> finish orchestrator helper.
 */

export interface JsonSchemaTool {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required: string[];
  };
}

export const ZULORA_AGENT_TOOLS: readonly JsonSchemaTool[] = Object.freeze([
  {
    name: 'web_search',
    description: 'Search the live internet for up-to-date facts, news, documentation, pricing, and citations.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Concise search query' },
        searchDepth: { type: 'string', description: 'Search depth', enum: ['basic', 'advanced'] },
        includeImages: { type: 'string', description: 'Whether to include verified web photographs', enum: ['true', 'false'] }
      },
      required: ['query']
    }
  },
  {
    name: 'web_extract',
    description: 'Extract clean readable text from specific HTTPS web URLs.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full HTTPS URL to extract' }
      },
      required: ['url']
    }
  },
  {
    name: 'verify_html_sandbox',
    description: 'Validate generated HTML/CSS/JS/Three.js artifacts for balanced structure, unclosed scripts/tags, and placeholder truncation.',
    parameters: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'Full HTML artifact source to inspect' }
      },
      required: ['html']
    }
  }
]);

export interface AgentLoopStep {
  phase: 'plan' | 'tool_call' | 'inspect' | 'retry' | 'finish';
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
}

export interface VerifyHtmlResult {
  valid: boolean;
  issues: string[];
}

export function verifyHtmlArtifactStructure(html: string): VerifyHtmlResult {
  const source = String(html || '').trim();
  const issues: string[] = [];
  if (!source) issues.push('Empty HTML artifact');
  if (/<html/i.test(source) && !/<\/html>/i.test(source)) issues.push('Missing closing </html> tag (possible truncation)');
  const scriptOpens = (source.match(/<script(?:\s[^>]*)?>/gi) || []).length;
  const scriptCloses = (source.match(/<\/script>/gi) || []).length;
  if (scriptOpens !== scriptCloses) issues.push('Unbalanced <script> tags');
  if (/\/\/\s*(?:TODO|rest of code|placeholder)/i.test(source)) issues.push('Contains unresolved placeholder comment');
  return { valid: issues.length === 0, issues };
}

export async function runAgentToolWithRetry<T>(
  toolName: string,
  execute: () => Promise<T>,
  onStep?: (step: AgentLoopStep) => void,
  maxRetries = 2
): Promise<T> {
  onStep?.({ phase: 'plan', label: `Planning ${toolName}`, status: 'running' });
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    onStep?.({
      phase: attempt === 0 ? 'tool_call' : 'retry',
      label: attempt === 0 ? `Calling ${toolName}` : `Retrying ${toolName} (${attempt}/${maxRetries})`,
      status: 'running'
    });
    try {
      const result = await execute();
      onStep?.({ phase: 'inspect', label: `Inspecting ${toolName} result`, status: 'done' });
      onStep?.({ phase: 'finish', label: `${toolName} completed`, status: 'done' });
      return result;
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries) {
        onStep?.({ phase: 'finish', label: `${toolName} failed`, status: 'error', detail: error instanceof Error ? error.message : String(error) });
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw lastError;
}
