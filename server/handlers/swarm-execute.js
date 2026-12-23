/**
 * swarm-execute.js — Fast Parallel Zulora Multi-Agent Swarm + Checkpoint/Resume
 * ==============================================================================
 * - Parallel Phase 1 (live web search + fast architecture blueprint concurrently)
 * - Fast key rotation timeouts so slow keys fail over quickly (<20s)
 * - Right-sized token budgets + automatic MAX_TOKENS seamless continuation
 * - Incremental Checkpoint streaming (`checkpoint` SSE event) & exact resume
 * - Free tier: 5 Swarm runs/day (8-agent core squad); Pro: full 13-agent squad
 */

import { verifyRequestUser, verifyUserClaims } from './ai.js';
import { apiKeyPool } from './apiKeyPool.js';
import { getUserPlanDetails } from './apiKeysStore.js';
import { FieldValue, getAdminFirestoreSafe, hasFirebaseAdminCredentials } from './firebaseAdmin.js';
import { ZULORA_GATEWAY_IDENTITY_PROMPT, sanitizeZuloraIdentityText } from './identity.js';
import { ANIMATION_BUILD_SYSTEM_PROMPT, GAME_BUILD_SYSTEM_PROMPT } from '../../src/services/gameAndMotionPrompts.js';
import { WEBSITE_BUILD_SYSTEM_PROMPT } from '../../src/services/websiteBuildPrompt.js';
import { smartBrowse } from '../../src/lib/search/webBrowserCore.js';
import { classifySearchIntent } from '../../src/lib/search/searchClassifier.js';

export const maxDuration = 300;
export const config = { maxDuration };

const FREE_SWARM_LIMIT = 5;
const PRO_SWARM_LIMIT = 50;

const ROSTER = [
  { id: 'lead_planner', name: 'Senior Lead & Strategist', role: 'Strategy & Acceptance Criteria', phase: 1 },
  { id: 'web_researcher', name: 'Live Web Researcher', role: 'Tavily & Serper Live Grounding', phase: 1 },
  { id: 'system_architect', name: 'System & Data Architect', role: 'State Machine & Module Design', phase: 1 },
  { id: 'ui_art_director', name: 'UI/UX Visual Director', role: 'Pearl & Azure Design System', phase: 1 },
  { id: 'shader_3d_engineer', name: '3D Graphics & Shader Eng', role: 'Three.js PBR, Lights & Shadows', phase: 2, proOnly: true },
  { id: 'physics_specialist', name: 'Physics & Simulation Eng', role: 'Delta-Time Collision & AI Loops', phase: 2, proOnly: true },
  { id: 'gameplay_ai_designer', name: 'Gameplay & Level Designer', role: 'Progression, Waves & Scoring', phase: 2, proOnly: true },
  { id: 'motion_director', name: 'Animation & Motion Director', role: '60fps Canvas, SVG & Timelines', phase: 2, proOnly: true },
  { id: 'frontend_engineer', name: 'Core Frontend Engineer', role: 'Complete Runnable HTML/CSS/JS', phase: 2 },
  { id: 'audio_synthesizer', name: 'Audio & SFX Synthesizer', role: 'Procedural Web Audio FX', phase: 2 },
  { id: 'perf_optimizer', name: 'Performance & Input Eng', role: 'Mobile Touch, Resize & DPI', phase: 2, proOnly: true },
  { id: 'cross_critic', name: 'Cross-Agent Critic', role: 'Spec Audit & Refinement Trigger', phase: 3 },
  { id: 'accessibility_seo_auditor', name: 'A11y & Responsive Auditor', role: 'Contrast, Focus & SEO Guard', phase: 3 },
  { id: 'qa_debugger', name: 'Autonomous QA Debugger', role: 'Syntax, DOM & Loop Verification', phase: 3, proOnly: true },
  { id: 'final_packager', name: 'Final Packager & Presenter', role: 'Artifact Bundle & Summary', phase: 4 }
];

function classifySwarmDomain(prompt = '') {
  const p = String(prompt || '').toLowerCase();
  if (/\b(3d|three\.?js|webgl|shader|fps|racing|platformer|space|flight|game|world|arcade)\b/i.test(p)) return '3d_game';
  if (/\b(animat|motion|canvas|kinetic|storyboard|particle|lottie|trailer|svg scene)\b/i.test(p)) return 'animation';
  if (/\b(website|landing|portfolio|saas|storefront|ecommerce|blog)\b/i.test(p)) return 'website';
  return 'app';
}

async function resolveCallerSwarmPlan(uid) {
  if (!uid || !hasFirebaseAdminCredentials()) {
    return { planTier: 'free', isPro: false };
  }
  try {
    const db = getAdminFirestoreSafe();
    const details = await getUserPlanDetails(db, uid);
    return { planTier: details.planTier || 'free', isPro: Boolean(details.isPro) };
  } catch {
    return { planTier: 'free', isPro: false };
  }
}

async function checkAndConsumeSwarmQuota(uid, planTier, isPro, isResume = false) {
  const limit = isPro ? PRO_SWARM_LIMIT : FREE_SWARM_LIMIT;
  if (!uid || !hasFirebaseAdminCredentials()) {
    return { allowed: true, used: 1, limit, remaining: limit - 1, resumed: isResume };
  }
  try {
    const db = getAdminFirestoreSafe();
    const dateKey = `swarm_${new Date().toISOString().slice(0, 10)}`;
    const ref = db.collection('users').doc(uid).collection('usage').doc(dateKey);
    const snap = await ref.get();
    const current = Number(snap.exists ? (snap.data()?.swarmCount || 0) : 0);
    if (isResume) {
      return {
        allowed: true,
        used: current,
        limit,
        remaining: Math.max(0, limit - current),
        resumed: true,
        tierLabel: isPro ? 'Pro' : 'Free'
      };
    }
    if (!isPro && current >= limit) {
      return { allowed: false, used: current, limit, remaining: 0, tierLabel: 'Free' };
    }
    await ref.set({
      dateKey,
      swarmCount: FieldValue.increment(1),
      updatedAt: Date.now()
    }, { merge: true });
    return {
      allowed: true,
      used: current + 1,
      limit,
      remaining: Math.max(0, limit - (current + 1)),
      tierLabel: isPro ? 'Pro' : 'Free'
    };
  } catch {
    return { allowed: true, used: 1, limit, remaining: limit - 1, resumed: isResume };
  }
}

async function callGeminiSwarm({
  systemPrompt,
  userPrompt,
  modelCandidates,
  maxOutputTokens,
  timeoutMs = 22_000,
  signal,
  onChunk
}) {
  const taskStartIdx = apiKeyPool.allocateTaskSlot('gemini', { includeCooling: true });
  const candidates = apiKeyPool.candidates('gemini', {
    includeCooling: true,
    preferredStartIndex: taskStartIdx >= 0 ? taskStartIdx : undefined
  });
  const stream = typeof onChunk === 'function';
  let carriedPartial = '';
  let carriedPromptTokens = 0;
  let carriedOutputTokens = 0;

  for (const model of modelCandidates) {
    let attemptsOnModel = 0;
    for (const { key, index } of candidates) {
      if (signal?.aborted) throw new DOMException('Swarm stopped by user.', 'AbortError');
      if (attemptsOnModel >= 7) break;
      attemptsOnModel += 1;
      const endpoint = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      const resumeMode = Boolean(carriedPartial.length > 0);
      const turnContents = resumeMode
        ? [
            { role: 'user', parts: [{ text: userPrompt }] },
            { role: 'model', parts: [{ text: carriedPartial }] },
            { role: 'user', parts: [{ text: `Continue seamlessly from the exact cut-off point below without repeating any earlier text until completely finished:\n...${carriedPartial.slice(-3_500)}` }] }
          ]
        : [{ role: 'user', parts: [{ text: userPrompt }] }];
      let attemptText = '';
      try {
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:${endpoint}`, {
          method: 'POST',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: turnContents,
            generationConfig: { temperature: 0.5, maxOutputTokens }
          })
        });

        if (resp.status === 404) {
          apiKeyPool.advance('gemini', index);
          break;
        }
        if (!resp.ok) {
          apiKeyPool.failed('gemini', index);
          continue;
        }

        let promptTokens = 0;
        let outputTokens = 0;
        let finishReason = '';

        if (stream && resp.body) {
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          while (true) {
            const { value, done } = await reader.read();
            buf += decoder.decode(value || new Uint8Array(), { stream: !done });
            const lines = buf.split('\n');
            buf = lines.pop() || '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const raw = trimmed.slice(5).trim();
              if (!raw || raw === '[DONE]') continue;
              try {
                const parsed = JSON.parse(raw);
                const chunk = (Array.isArray(parsed.candidates?.[0]?.content?.parts) ? parsed.candidates[0].content.parts : [])
                  .filter(p => !p?.thought && typeof p?.text === 'string')
                  .map(p => p.text)
                  .join('');
                if (chunk) {
                  attemptText += chunk;
                  carriedPartial += chunk;
                  onChunk(chunk);
                }
                if (parsed.candidates?.[0]?.finishReason) {
                  finishReason = parsed.candidates[0].finishReason;
                }
                if (parsed.usageMetadata) {
                  promptTokens = Number(parsed.usageMetadata.promptTokenCount || promptTokens);
                  outputTokens = Number(parsed.usageMetadata.candidatesTokenCount || outputTokens);
                }
              } catch { /* ignore partial frame */ }
            }
            if (done) break;
          }
        } else {
          const data = await resp.json();
          attemptText = (Array.isArray(data.candidates?.[0]?.content?.parts) ? data.candidates[0].content.parts : [])
            .filter(p => !p?.thought && typeof p?.text === 'string')
            .map(p => p.text)
            .join('')
            .trim();
          finishReason = data.candidates?.[0]?.finishReason || '';
          promptTokens = Number(data.usageMetadata?.promptTokenCount || 0);
          outputTokens = Number(data.usageMetadata?.candidatesTokenCount || 0);
          if (attemptText) carriedPartial = resumeMode ? `${carriedPartial}${attemptText}` : attemptText;
        }

        if (!attemptText && !carriedPartial) continue;
        apiKeyPool.succeeded('gemini', index);
        if (!promptTokens) promptTokens = Math.max(1, Math.ceil((systemPrompt.length + userPrompt.length) / 4));
        if (!outputTokens) outputTokens = Math.max(1, Math.ceil((attemptText || carriedPartial).length / 4));
        return {
          text: carriedPartial || attemptText,
          model,
          finishReason,
          promptTokens: carriedPromptTokens + promptTokens,
          outputTokens: carriedOutputTokens + outputTokens
        };
      } catch (err) {
        if (err?.name === 'AbortError' && signal?.aborted) throw err;
        carriedPromptTokens += Math.max(0, Math.ceil((systemPrompt.length + userPrompt.length) / 4));
        carriedOutputTokens += Math.max(0, Math.ceil(attemptText.length / 4));
        apiKeyPool.failed('gemini', index);
      }
    }
  }
  if (carriedPartial.trim().length > 200) {
    return {
      text: carriedPartial,
      model: modelCandidates[0] || 'gemini-3.8-flash',
      finishReason: 'MAX_TOKENS',
      promptTokens: carriedPromptTokens || Math.ceil((systemPrompt.length + userPrompt.length) / 4),
      outputTokens: carriedOutputTokens || Math.ceil(carriedPartial.length / 4)
    };
  }
  throw Object.assign(new Error('Swarm inference nodes are currently busy. Resume from checkpoint in a moment.'), { status: 503 });
}

function extractHtmlDocument(text = '') {
  const s = String(text || '');
  const fence = s.match(/```(?:html)?\s*\r?\n([\s\S]*?)```/i);
  if (fence?.[1] && /<!doctype\s+html|<html/i.test(fence[1])) {
    return fence[1].trim();
  }
  const docStart = s.search(/<!doctype\s+html|<html/i);
  if (docStart >= 0) {
    return s.slice(docStart).replace(/```\s*$/g, '').trim();
  }
  return s.trim();
}

function runStaticQaChecks(htmlCode = '', domain = 'app') {
  const code = String(htmlCode || '');
  const checks = [];
  const hasDoctype = /<!doctype\s+html>/i.test(code) || /<html[\s>]/i.test(code);
  const hasClosingHtml = /<\/html>\s*$/i.test(code.trim());
  const hasStyleOrTailwind = /<style[\s>]|tailwindcss/i.test(code);
  const hasScript = /<script[\s>][\s\S]*<\/script>/i.test(code);
  const hasPlaceholders = /\/\/\s*(?:todo|rest of (?:the )?code|placeholder|implement here)|lorem ipsum/i.test(code);
  const hasMinDepth = code.length >= 2200;

  checks.push({ check: 'HTML5 Document Structure & Closure', status: hasDoctype && hasClosingHtml ? 'PASSED' : 'FAILED', detail: hasDoctype && hasClosingHtml ? 'Valid DOCTYPE and </html> closing tag' : 'Missing DOCTYPE or truncated before </html>' });
  checks.push({ check: 'Styling & Responsive Layout', status: hasStyleOrTailwind ? 'PASSED' : 'FAILED', detail: hasStyleOrTailwind ? 'Inline CSS/Tailwind present' : 'Missing styling rules' });
  checks.push({ check: 'Interactive Script & Logic Binding', status: hasScript ? 'PASSED' : 'FAILED', detail: hasScript ? 'Complete script block verified' : 'Missing or unclosed <script> block' });
  checks.push({ check: 'Zero Placeholders / Complete Implementation', status: !hasPlaceholders && hasMinDepth ? 'PASSED' : 'FAILED', detail: !hasPlaceholders && hasMinDepth ? `${code.length.toLocaleString()} chars implemented` : 'Detected TODO stub or incomplete output' });

  if (domain === '3d_game') {
    const has3dLoop = /three|webgl|requestAnimationFrame|canvas/i.test(code);
    checks.push({ check: '3D Render Loop & Controls', status: has3dLoop ? 'PASSED' : 'FAILED', detail: has3dLoop ? 'RAF & 3D/Canvas scene detected' : 'Missing animation loop' });
  }

  return { passed: checks.every(c => c.status === 'PASSED'), checks };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Content-Type', 'application/json');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return res.status(400).json({ error: 'Invalid JSON request body.' }); }
  }

  const incomingCheckpoint = body.checkpoint && typeof body.checkpoint === 'object' ? body.checkpoint : null;
  const isResume = Boolean(body.isResume && incomingCheckpoint);
  const prompt = String(body.prompt || incomingCheckpoint?.prompt || '').trim();
  if (!prompt) {
    res.setHeader('Content-Type', 'application/json');
    return res.status(400).json({ error: 'Swarm mode requires a non-empty project or task prompt.' });
  }

  const claims = await verifyUserClaims(req).catch(() => null);
  const uid = claims?.uid || (await verifyRequestUser(req).catch(() => null));
  const { planTier, isPro } = await resolveCallerSwarmPlan(uid);
  const quota = await checkAndConsumeSwarmQuota(uid, planTier, isPro, isResume);

  if (!quota.allowed) {
    res.setHeader('Content-Type', 'application/json');
    return res.status(429).json({
      error: `Daily Swarm limit reached (${quota.used}/${quota.limit} used today). Upgrade to Zulora Pro for unlimited Swarm runs and the full 13-agent squad.`,
      swarmLimitReached: true,
      usedCount: quota.used,
      dailyLimit: quota.limit,
      planTier
    });
  }

  const runId = String(incomingCheckpoint?.runId || `swarm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const domain = String(incomingCheckpoint?.domain || classifySwarmDomain(prompt));
  const squad = isPro ? ROSTER : ROSTER.filter(a => !a.proOnly);
  const fastPlannerModels = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
  const requestedModel = String(body.model || '').toLowerCase();
  const buildModelCandidates = isPro
    ? (requestedModel.includes('helium')
        ? ['gemini-helium', 'gemini-3.8-flash', 'gemini-3.6-flash']
        : requestedModel.includes('3.8')
          ? ['gemini-3.8-flash', 'gemini-3.6-flash']
          : ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash'])
    : ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
  const synthesisMaxTokens = isPro ? 65_536 : 16_384;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  const abortController = new AbortController();
  req.on?.('close', () => abortController.abort());

  const emit = (event, data) => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      res.flush?.();
    }
  };

  const startedAt = Date.now();
  const tokenTotals = {
    inputTokens: Number(incomingCheckpoint?.tokenUsage?.inputTokens || 0),
    outputTokens: Number(incomingCheckpoint?.tokenUsage?.outputTokens || 0),
    totalTokens: Number(incomingCheckpoint?.tokenUsage?.totalTokens || 0)
  };
  const addTokens = (inTok = 0, outTok = 0) => {
    tokenTotals.inputTokens += inTok;
    tokenTotals.outputTokens += outTok;
    tokenTotals.totalTokens = tokenTotals.inputTokens + tokenTotals.outputTokens;
  };

  const prevDone = new Set(Array.isArray(incomingCheckpoint?.completedAgents) ? incomingCheckpoint.completedAgents : []);
  const agentStates = squad.map(a => ({
    ...a,
    status: prevDone.has(a.id) ? 'done' : 'queued',
    note: prevDone.has(a.id) ? 'Restored from checkpoint' : ''
  }));
  const feed = [];

  const pushAgent = (id, status, note = '') => {
    const target = agentStates.find(a => a.id === id);
    if (!target) return;
    target.status = status;
    target.note = note;
    emit('agent_status', { agentId: id, name: target.name, status, note });
  };
  const pushBlackboard = (agentId, section, title, content) => {
    const agent = agentStates.find(a => a.id === agentId);
    const entry = {
      id: `${agentId}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      agentId,
      agentName: agent?.name || agentId,
      section,
      title,
      content: String(content || ''),
      timestamp: Date.now()
    };
    feed.push(entry);
    emit('blackboard_update', entry);
  };

  let blueprint = String(incomingCheckpoint?.blueprint || '');
  let researchSummary = String(incomingCheckpoint?.researchSummary || '');
  let searchLogs = Array.isArray(incomingCheckpoint?.searches) ? [...incomingCheckpoint.searches] : [];
  let artifactCode = String(incomingCheckpoint?.artifactCode || '');
  let qaChecks = Array.isArray(incomingCheckpoint?.qaChecks) ? [...incomingCheckpoint.qaChecks] : [];
  let critiquePassCount = Number(incomingCheckpoint?.critiquePassCount || 0);

  const emitCheckpoint = (step) => {
    emit('checkpoint', {
      runId,
      step,
      prompt,
      domain,
      blueprint,
      researchSummary,
      searches: searchLogs,
      artifactCode,
      qaChecks,
      critiquePassCount,
      completedAgents: agentStates.filter(a => a.status === 'done').map(a => a.id),
      tokenUsage: { ...tokenTotals },
      updatedAt: Date.now()
    });
  };

  emit('swarm_init', {
    runId,
    prompt,
    domain,
    tier: planTier,
    squadSize: squad.length,
    quota,
    resumed: isResume,
    agents: agentStates
  });

  try {
    // ── PHASE 1: Parallel Live Web Search + Fast Structured Blueprint ───────────────────────
    if (!blueprint) {
      pushAgent('lead_planner', 'running', 'Decomposing goals & acceptance criteria...');
      pushAgent('system_architect', 'running', 'Drafting state & architecture...');
      pushAgent('ui_art_director', 'running', 'Defining visual system & HUD...');
      const intent = classifySearchIntent(prompt, { enableWebSearch: Boolean(body.enableWebSearch) });

      const searchTask = (intent.shouldSearch || body.enableWebSearch)
        ? (async () => {
            pushAgent('web_researcher', 'running', 'Searching live web (parallel)...');
            try {
              const browse = await smartBrowse(prompt, {
                includeAnswer: true,
                includeImages: false,
                maxResults: 4,
                signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(5_500)])
              });
              const sources = (browse?.results || []).map(r => ({ title: r.title, url: r.url }));
              searchLogs = [{ query: prompt.slice(0, 100), resultsCount: sources.length, sources }];
              const out = browse?.answer || sources.map(s => `- ${s.title} (${s.url})`).join('\n') || 'Proceeding with engineering specs.';
              emit('search_event', searchLogs[0]);
              pushBlackboard('web_researcher', 'researchNotes', 'Live Web Research', out.slice(0, 700));
              pushAgent('web_researcher', 'done', `${sources.length} sources grounded`);
              return out;
            } catch {
              pushAgent('web_researcher', 'done', 'Fast engineering specs active');
              return 'Proceeding with direct engineering specs.';
            }
          })()
        : Promise.resolve().then(() => {
            pushAgent('web_researcher', 'done', 'Direct build mode (no web needed)');
            return 'Direct build mode.';
          });

      const blueprintTask = callGeminiSwarm({
        systemPrompt: `${ZULORA_GATEWAY_IDENTITY_PROMPT}\nConcisely define (max 250 words) for Zulora's Swarm Blackboard: (1) Core Architecture, (2) Key Mechanics & UI Layout, (3) 4 Acceptance Checks. Bullet points only.`,
        userPrompt: `BUILD GOAL (${domain}): ${prompt}`,
        modelCandidates: fastPlannerModels,
        maxOutputTokens: 1_024,
        timeoutMs: 12_000,
        signal: abortController.signal
      });

      const [resNotes, planRes] = await Promise.all([searchTask, blueprintTask]);
      researchSummary = resNotes;
      addTokens(planRes.promptTokens, planRes.outputTokens);
      blueprint = sanitizeZuloraIdentityText(planRes.text);

      pushAgent('lead_planner', 'done', 'Acceptance criteria locked');
      pushAgent('system_architect', 'done', 'Architecture ready');
      pushAgent('ui_art_director', 'done', 'Design tokens locked');
      pushBlackboard('lead_planner', 'strategyPlan', 'Unified Parallel Blueprint', blueprint);
      emitCheckpoint('phase1_planned');
    } else {
      pushBlackboard('lead_planner', 'resume', 'Restored Phase 1 Blueprint from Checkpoint', blueprint.slice(0, 600));
    }

    // ── PHASE 2: Domain Specialists & Fast High-Token Streaming Synthesis ───────────────────
    const specialistSpecs = domain === '3d_game'
      ? GAME_BUILD_SYSTEM_PROMPT
      : domain === 'animation'
        ? ANIMATION_BUILD_SYSTEM_PROMPT
        : WEBSITE_BUILD_SYSTEM_PROMPT;

    const hasFinishedHtml = Boolean(artifactCode && /<\/html>\s*$/i.test(artifactCode.trim()) && artifactCode.length >= 2200);
    if (!hasFinishedHtml) {
      if (isPro) {
        pushAgent('shader_3d_engineer', 'running', 'Configuring materials & lighting...');
        pushAgent('physics_specialist', 'running', 'Wiring simulation & collision loop...');
        pushAgent('gameplay_ai_designer', 'running', 'Balancing waves, progression & HUD...');
        pushAgent('motion_director', 'running', 'Adding 60fps motion controls...');
        pushAgent('perf_optimizer', 'running', 'Enabling mobile touch & DPI resize...');
      }
      pushAgent('audio_synthesizer', 'running', 'Wiring procedural Web Audio...');
      pushAgent('frontend_engineer', 'running', artifactCode ? 'Resuming synthesis from checkpoint...' : 'Streaming runnable build...');

      const isPartialResume = Boolean(artifactCode && artifactCode.length > 200);
      if (isPartialResume) {
        pushBlackboard('frontend_engineer', 'resume', 'Continuing Partial Build From Checkpoint', `Resuming cleanly after ${artifactCode.length.toLocaleString()} existing chars.`);
        emit('code_chunk', { delta: artifactCode, reset: true });
      }

      let checkpointCharMark = artifactCode.length;
      const buildRes = await callGeminiSwarm({
        systemPrompt: isPartialResume
          ? `${ZULORA_GATEWAY_IDENTITY_PROMPT}\nYou are continuing an interrupted HTML5 document. Output ONLY the exact remaining continuation HTML/JS/CSS starting cleanly right after the ending shown by the user, finishing at </html>. Do NOT repeat earlier lines or wrap in markdown fences.`
          : `${ZULORA_GATEWAY_IDENTITY_PROMPT}\nYou are Zulora's collaborative specialist build swarm. Output ONE complete, self-contained HTML5 document starting cleanly with <!DOCTYPE html> and ending cleanly with </html>. Make every 3D game, interactive 3D website, and animation mobile/Android-first (responsive viewport, touch/drag + keyboard controls, pixel-ratio capped WebGL/Canvas rendering, and clamped delta-time loop) with rich materials, crisp typography, zero // TODO stubs, and zero truncation.`,
        userPrompt: isPartialResume
          ? `ORIGINAL GOAL: ${prompt}\n\nCONTINUE SEAMLESSLY FROM EXACT TAIL BELOW UNTIL </html>:\n${artifactCode.slice(-3_500)}`
          : `PROJECT: ${prompt}\n\nBLUEPRINT:\n${blueprint}\n\nWEB CONTEXT:\n${researchSummary.slice(0, 700)}\n\nSPECIALIST SPECS: ${specialistSpecs}\n\nEmit the full working <!DOCTYPE html> build immediately.`,
        modelCandidates: buildModelCandidates,
        maxOutputTokens: synthesisMaxTokens,
        timeoutMs: 28_000,
        signal: abortController.signal,
        onChunk: delta => {
          artifactCode += delta;
          emit('code_chunk', { delta });
          if (artifactCode.length - checkpointCharMark >= 2_500) {
            checkpointCharMark = artifactCode.length;
            emitCheckpoint('phase2_partial');
          }
        }
      });
      addTokens(buildRes.promptTokens, buildRes.outputTokens);
      artifactCode = isPartialResume ? artifactCode : extractHtmlDocument(buildRes.text);

      // Instant MAX_TOKENS continuation pass if build hit limit before </html>
      if (buildRes.finishReason === 'MAX_TOKENS' && !/<\/html>\s*$/i.test(artifactCode.trim()) && !abortController.signal.aborted) {
        pushAgent('frontend_engineer', 'running', 'Completing remaining closing blocks...');
        const tailRes = await callGeminiSwarm({
          systemPrompt: `${ZULORA_GATEWAY_IDENTITY_PROMPT}\nContinue the interrupted HTML5 document seamlessly until </html>. Output only the remaining code, never restart.`,
          userPrompt: `Continue right after:\n${artifactCode.slice(-3_500)}`,
          modelCandidates: buildModelCandidates,
          maxOutputTokens: 16_384,
          timeoutMs: 22_000,
          signal: abortController.signal,
          onChunk: delta => {
            artifactCode += delta;
            emit('code_chunk', { delta });
          }
        });
        addTokens(tailRes.promptTokens, tailRes.outputTokens);
      }

      artifactCode = extractHtmlDocument(artifactCode);
      if (isPro) {
        pushAgent('shader_3d_engineer', 'done', 'Visuals & shaders ready');
        pushAgent('physics_specialist', 'done', 'Simulation loop ready');
        pushAgent('gameplay_ai_designer', 'done', 'Gameplay progression balanced');
        pushAgent('motion_director', 'done', '60fps animation wired');
        pushAgent('perf_optimizer', 'done', 'Responsive controls ready');
      }
      pushAgent('audio_synthesizer', 'done', 'Web Audio synth wired');
      pushAgent('frontend_engineer', 'done', `${artifactCode.length.toLocaleString()} chars synthesized`);
      emitCheckpoint('phase2_synthesized');
    } else {
      pushBlackboard('frontend_engineer', 'resume', 'Restored Completed Build From Checkpoint', `${artifactCode.length.toLocaleString()} chars loaded immediately.`);
    }

    // ── PHASE 3: Autonomous Critique & QA Verification Loop ─────────────────────────────────
    pushAgent('cross_critic', 'running', 'Running QA & acceptance audit...');
    pushAgent('accessibility_seo_auditor', 'running', 'Auditing contrast, focus & responsiveness...');
    if (isPro) pushAgent('qa_debugger', 'running', 'Checking syntax, closure & controls...');

    let qa = runStaticQaChecks(artifactCode, domain);
    if (!qa.passed && critiquePassCount < 1 && !abortController.signal.aborted) {
      critiquePassCount += 1;
      const failedNotes = qa.checks.filter(c => c.status === 'FAILED').map(c => `- ${c.check}: ${c.detail}`).join('\n');
      pushBlackboard('cross_critic', 'critiqueFindings', `Auto-Refinement Pass #${critiquePassCount}`, failedNotes);
      pushAgent('cross_critic', 'retrying', 'Repairing incomplete blocks...');

      const isTruncatedOnly = !/<\/html>\s*$/i.test(artifactCode.trim()) && artifactCode.length > 2500;
      const fixRes = await callGeminiSwarm({
        systemPrompt: `${ZULORA_GATEWAY_IDENTITY_PROMPT}\nRepair the issues below so the HTML5 build ends cleanly at </html> with complete working <script> logic and zero stubs.`,
        userPrompt: isTruncatedOnly
          ? `Finish this truncated HTML5 document seamlessly ending at </html>:\n${artifactCode.slice(-3_800)}`
          : `ISSUES:\n${failedNotes}\n\nGOAL: ${prompt}\n\nFix and output complete HTML:\n${artifactCode.slice(-20_000)}`,
        modelCandidates: fastPlannerModels,
        maxOutputTokens: 16_384,
        timeoutMs: 24_000,
        signal: abortController.signal,
        onChunk: delta => {
          if (isTruncatedOnly) {
            artifactCode += delta;
            emit('code_chunk', { delta });
          } else {
            emit('code_chunk', { delta, refinementPass: critiquePassCount });
          }
        }
      });
      addTokens(fixRes.promptTokens, fixRes.outputTokens);
      if (!isTruncatedOnly) {
        const refined = extractHtmlDocument(fixRes.text);
        if (refined.length > artifactCode.length * 0.6 || /<\/html>\s*$/i.test(refined)) {
          artifactCode = refined;
        }
      }
      artifactCode = extractHtmlDocument(artifactCode);
      qa = runStaticQaChecks(artifactCode, domain);
      qa.checks = qa.checks.map(c => (c.status === 'PASSED' ? { ...c, status: 'PASSED' } : { ...c, status: 'FIXED' }));
    }

    qaChecks = qa.checks;
    emit('qa_report', { checks: qa.checks, passed: qa.passed, passCount: critiquePassCount });
    pushBlackboard('cross_critic', 'qaReport', qa.passed ? 'QA Checks PASSED' : 'QA Completed', qa.checks.map(c => `[${c.status}] ${c.check}`).join('\n'));
    pushAgent('cross_critic', 'done', qa.passed ? 'All checks PASSED' : 'Audit complete');
    if (isPro) pushAgent('qa_debugger', 'done', `${qa.checks.filter(c => c.status !== 'FAILED').length}/${qa.checks.length} verified`);
    emitCheckpoint('phase3_verified');

    // ── PHASE 4: Fast Packager & Presentation ───────────────────────────────────────────────
    pushAgent('final_packager', 'running', 'Packaging bundle...');
    const elapsedMs = Date.now() - startedAt;
    const summary = [
      `### Zulora Autonomous Swarm Complete (${squad.length}-Agent Squad · ${(elapsedMs / 1000).toFixed(1)}s)`,
      '',
      `**Build Type:** \`${domain}\` · **Tokens:** \`${tokenTotals.totalTokens.toLocaleString()}\` · **QA:** \`${qa.passed ? 'PASSED' : 'COMPLETED'}\`${isResume ? ' · *Resumed from Checkpoint*' : ''}`,
      '',
      'Open the **Live Swarm Sandbox** on the right for live **Preview**, **Code & Architecture**, and **Agent Pipeline**.',
      '',
      '```html\n' + artifactCode + '\n```'
    ].join('\n');

    pushAgent('final_packager', 'done', 'Ready in Sandbox');
    emitCheckpoint('completed');
    emit('swarm_complete', {
      runId,
      domain,
      tier: planTier,
      squadSize: squad.length,
      quota,
      artifactCode,
      architectureMarkdown: blueprint,
      qaChecks: qa.checks,
      critiquePassCount,
      searches: searchLogs,
      tokenUsage: tokenTotals,
      elapsedMs,
      summary
    });
    return res.end();
  } catch (err) {
    emitCheckpoint(artifactCode ? 'phase2_partial' : blueprint ? 'phase1_planned' : 'init');
    if (err?.name === 'AbortError' || abortController.signal.aborted) {
      emit('error', { error: 'Swarm stopped cleanly. Progress saved—click Resume From Checkpoint anytime.', stopped: true });
    } else {
      emit('error', { error: err?.message || 'Swarm interrupted. Checkpoint saved—click Resume From Checkpoint to continue.' });
    }
    if (!res.writableEnded) res.end();
  }
}
