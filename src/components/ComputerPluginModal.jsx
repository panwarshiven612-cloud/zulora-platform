import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X, Plug, Terminal, Play, Pause, RotateCcw, ChevronDown,
  ChevronUp, CheckCircle2, AlertCircle, Loader2, ExternalLink,
  Mic, Send, MonitorPlay, Zap, Clock, Download, Square,
  Sparkles, Crown, MessageSquare, Mail, FileText, Globe, Bot
} from 'lucide-react';
import {
  checkExtensionConnected,
  executeCommand,
  pauseTask,
  resumeTask,
  cancelTask,
  onStatusUpdate,
  parseCommandToSteps
} from '../services/browserAgentEngine';
import { useAuth } from '../context/AuthContext';
import { db } from '../services/firebase';
import { doc, getDoc, setDoc } from 'firebase/firestore';

// ─── Status Badge Config ──────────────────────────────────────────────────────
const STATUS_CONFIG = {
  idle:    { label: 'Idle',       color: 'text-slate-500', bg: 'bg-slate-100 dark:bg-slate-800',       dot: 'bg-slate-400' },
  running: { label: 'Running…',   color: 'text-sky-600',   bg: 'bg-sky-50 dark:bg-sky-950/60',         dot: 'bg-sky-500 animate-pulse' },
  paused:  { label: 'Paused',     color: 'text-amber-600', bg: 'bg-amber-50 dark:bg-amber-950/30',     dot: 'bg-amber-500' },
  done:    { label: 'Complete ✓', color: 'text-emerald-600', bg: 'bg-emerald-50 dark:bg-emerald-950/30', dot: 'bg-emerald-500' },
  error:   { label: 'Error',      color: 'text-red-600',   bg: 'bg-red-50 dark:bg-red-950/30',         dot: 'bg-red-500' },
};

const STEP_ICON = {
  running: <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin shrink-0" />,
  done:    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />,
  error:   <AlertCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />,
  paused:  <Pause className="w-3.5 h-3.5 text-amber-500 shrink-0" />,
  pending: <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />,
};

const APP_BADGE = {
  Gmail:           { icon: <Mail className="w-3 h-3 text-red-500" />, bg: 'bg-red-50 dark:bg-red-950/40 text-red-600' },
  WhatsApp:        { icon: <MessageSquare className="w-3 h-3 text-emerald-500" />, bg: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600' },
  ChatGPT:         { icon: <Bot className="w-3 h-3 text-teal-500" />, bg: 'bg-teal-50 dark:bg-teal-950/40 text-teal-600' },
  Gemini:          { icon: <Sparkles className="w-3 h-3 text-sky-500" />, bg: 'bg-sky-50 dark:bg-sky-950/40 text-sky-600' },
  'Screen Reader': { icon: <Globe className="w-3 h-3 text-indigo-500" />, bg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600' },
  'PDF Exporter':  { icon: <FileText className="w-3 h-3 text-amber-500" />, bg: 'bg-amber-50 dark:bg-amber-950/40 text-amber-600' },
  'Code Exporter': { icon: <Terminal className="w-3 h-3 text-violet-500" />, bg: 'bg-violet-50 dark:bg-violet-950/40 text-violet-600' },
  Google:          { icon: <Globe className="w-3 h-3 text-blue-500" />, bg: 'bg-blue-50 dark:bg-blue-950/40 text-blue-600' },
  Browser:         { icon: <Globe className="w-3 h-3 text-slate-500" />, bg: 'bg-slate-100 dark:bg-slate-800 text-slate-600' }
};

// ─── Multi-App Quick Tasks ────────────────────────────────────────────────────
const QUICK_TASKS = [
  { label: '💎 Pearl Email',    command: 'Draft email to client@example.com with subject Project Update using pearl template saying we are ahead of schedule' },
  { label: '🌊 Azure Letter',   command: 'Draft formal letter using azure template to team@company.com about quarterly review' },
  { label: '💬 WhatsApp',       command: 'Send whatsapp message to Alex saying I will join the meeting in 5 minutes' },
  { label: '🤖 ChatGPT Prompt', command: 'Open ChatGPT and ask for a complete Node.js Express server boilerplate' },
  { label: '👁️ Read Screen',    command: 'Summarize this page' },
];

const INSTALL_STEPS = [
  'Download the Zulora Computer Plugin ZIP below.',
  'Go to chrome://extensions in your browser.',
  'Enable "Developer mode" (toggle top-right).',
  'Click "Load unpacked" and select the extracted folder.',
  'Reload this page — the plugin connects automatically.',
];

export const DAILY_RUN_LIMIT = 10;

const getTodayDateString = () => new Date().toISOString().slice(0, 10);

const getInitialDailyUsage = () => {
  const savedDate = localStorage.getItem('zulora_plugin_last_date');
  const today = getTodayDateString();
  if (savedDate !== today) {
    localStorage.setItem('zulora_plugin_last_date', today);
    localStorage.setItem('zulora_plugin_daily_count', '0');
    return 0;
  }
  return parseInt(localStorage.getItem('zulora_plugin_daily_count') || '0', 10);
};

// ─── Component ────────────────────────────────────────────────────────────────
const ComputerPluginModal = () => null; // Computer Plugin removed
export default ComputerPluginModal;
