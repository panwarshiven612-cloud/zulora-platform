export type SwarmAgentId =
  | 'lead_planner'
  | 'web_researcher'
  | 'system_architect'
  | 'ui_art_director'
  | 'shader_3d_engineer'
  | 'physics_specialist'
  | 'gameplay_ai_designer'
  | 'motion_director'
  | 'frontend_engineer'
  | 'audio_synthesizer'
  | 'perf_optimizer'
  | 'cross_critic'
  | 'accessibility_seo_auditor'
  | 'qa_debugger'
  | 'final_packager';

export type SwarmAgentStatus = 'queued' | 'running' | 'done' | 'retrying' | 'skipped';

export interface SwarmAgentSpec {
  id: SwarmAgentId;
  name: string;
  role: string;
  phase: 1 | 2 | 3 | 4;
  proOnly?: boolean;
  status: SwarmAgentStatus;
  note?: string;
}

export interface SwarmBlackboardEntry {
  id: string;
  agentId: SwarmAgentId;
  agentName: string;
  section: string;
  title: string;
  content: string;
  timestamp: number;
}

export interface SwarmQaCheck {
  check: string;
  status: 'PASSED' | 'FAILED' | 'FIXED';
  detail?: string;
}

export interface SwarmCheckpoint {
  runId: string;
  step: 'init' | 'phase1_planned' | 'phase2_partial' | 'phase2_synthesized' | 'phase3_verified' | 'completed';
  prompt: string;
  domain: string;
  blueprint: string;
  researchSummary: string;
  searches: Array<{ query: string; resultsCount: number; sources: Array<{ title: string; url: string }> }>;
  artifactCode: string;
  qaChecks: SwarmQaCheck[];
  critiquePassCount: number;
  completedAgents: SwarmAgentId[];
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  updatedAt: number;
}

export interface SwarmBlackboardState {
  runId: string;
  prompt: string;
  domain: string;
  tier: 'free' | 'pro' | 'ultra';
  squadSize: number;
  agents: SwarmAgentSpec[];
  feed: SwarmBlackboardEntry[];
  searches: Array<{ query: string; resultsCount: number; sources: Array<{ title: string; url: string }> }>;
  artifactCode: string;
  architectureMarkdown: string;
  qaChecks: SwarmQaCheck[];
  critiquePassCount: number;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  status: 'idle' | 'running' | 'completed' | 'stopped' | 'error';
  elapsedMs?: number;
  errorMessage?: string;
  checkpoint?: SwarmCheckpoint;
}

export const SWARM_AGENT_ROSTER: Omit<SwarmAgentSpec, 'status'>[] = [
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
