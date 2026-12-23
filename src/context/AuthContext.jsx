import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { authService } from '../services/authService';
import { firestoreService, TIERS } from '../services/firestoreService';
import { rateLimiter } from '../services/rateLimiter';
import { db } from '../services/firebase';
import { requestPushPermission } from '../lib/firebase/messaging';

const noop = () => {};
const SAFE_AUTH_CONTEXT = {
  currentUser: null,
  user: null,
  isAuthenticated: false,
  userProfile: null,
  loading: true,
  tier: TIERS.FREE,
  limits: { chat: 60, image: 30, video: 4 },
  usage: { chatCount: 0, imageCount: 0, videoCount: 0 },
  theme: 'dark',
  toggleTheme: noop,
  signInWithGoogle: async () => ({ success: false, error: 'Authentication is unavailable.' }),
  logout: async () => {},
  refreshProfile: async () => null,
  isPro: false,
  checkUsage: async () => ({ allowed: false, error: 'Authentication is unavailable.' }),
  recordUsage: async () => null,
  isUsageModalOpen: false,
  setIsUsageModalOpen: noop,
  isPricingModalOpen: false,
  setIsPricingModalOpen: noop
};
const AuthContext = createContext(SAFE_AUTH_CONTEXT);
const PROFILE_TIMEOUT_MS = 4_500;
const AUTH_BOOTSTRAP_TIMEOUT_MS = 4_500;
const TOKEN_WINDOW_MS = 4 * 60 * 60 * 1000;
const LIGHT_THEME_MIGRATION_KEY = 'zulora_light_workspace_migrated_v1';
const FALLBACK_AVATAR = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#38bdf8"/><stop offset="1" stop-color="#6366f1"/></linearGradient></defs><rect width="64" height="64" rx="18" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#eaf7ff"/><path d="M12 58c2-13 9-20 20-20s18 7 20 20" fill="#eaf7ff"/></svg>')}`;

function createFallbackProfile(uid, user = {}) {
  const emailName = String(user?.email || '').split('@')[0];
  return {
    uid,
    displayName: user?.displayName || emailName || 'Zulora Member',
    email: user?.email || '',
    photoURL: user?.photoURL || FALLBACK_AVATAR,
    isPro: false,
    tier: TIERS.FREE,
    planTier: 'Free',
    usage: { chatCount: 0, imageCount: 0, videoCount: 0, tokenUsed: 0 }
  };
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = window.setTimeout(() => reject(new Error(`${label} timed out.`)), timeoutMs);
    })
  ]).finally(() => window.clearTimeout(timer));
}

function completeProfile(profile, fallback) {
  return {
    ...fallback,
    ...(profile || {}),
    uid: fallback.uid,
    displayName: profile?.displayName || fallback.displayName,
    email: profile?.email || fallback.email,
    photoURL: profile?.photoURL || fallback.photoURL,
    usage: { ...fallback.usage, ...(profile?.usage || {}) }
  };
}

async function hydratePersistentUsage(uid, profile) {
  if (!uid || !profile) return profile;
  const limits = firestoreService.getProfileLimits(profile);
  const tokenLimit = firestoreService.getProfileTokenLimit(profile);
  const types = ['chat', 'image', 'video'];
  const states = await Promise.all(types.map(type => rateLimiter.getStatus(uid, type, limits[type], tokenLimit)));
  const usage = { ...(profile.usage || {}) };
  const now = Date.now();
  const localTokens = states.reduce((total, state) => total + state.tokenCount, 0);
  const storedStart = Number(usage.tokenWindowStart) || 0;
  const storedIsCurrent = storedStart > 0 && storedStart <= now && now - storedStart < TOKEN_WINDOW_MS;
  const storedTokens = storedIsCurrent ? Math.max(0, Number(usage.tokenUsed) || 0) : 0;
  const consumedTokens = Math.max(storedTokens, localTokens);
  const tokenStarts = states.map(state => state.tokenCount ? state.tokenWindowStart : 0).filter(Boolean);
  const tokenWindowStart = Math.min(...[storedIsCurrent ? storedStart : 0, ...tokenStarts].filter(Boolean)) || now;
  const tokenResetTimes = states.map(state => state.tokenCount ? state.tokenResetAt : 0).filter(Boolean);
  if (storedIsCurrent && storedStart) tokenResetTimes.push(storedStart + TOKEN_WINDOW_MS);
  const tokenResetAt = Math.min(...tokenResetTimes) || now;
  types.forEach((type, index) => {
    const state = states[index];
    usage[`${type}Count`] = state.count;
    usage[`${type}WindowStart`] = state.windowStart;
    usage[`${type}UsedPercent`] = state.usedPercent;
    usage[`${type}ResetAt`] = state.resetAt;
    usage[`${type}TokenCount`] = state.tokenCount;
  });
  usage.tokenUsed = consumedTokens;
  usage.tokenWindowStart = tokenWindowStart;
  usage.tokenResetAt = tokenResetAt;
  usage.tokenUsedPercent = Math.min(100, Math.floor((consumedTokens / tokenLimit) * 100));
  const hydrated = {
    ...profile,
    textUsed: states[0].count,
    imageUsed: states[1].count,
    videoUsed: states[2].count,
    usage
  };
  try { localStorage.setItem(`zulora_store_user_${uid}`, JSON.stringify(hydrated)); }
  catch { /* The indexedDB quota ledger remains the persistent source. */ }
  return hydrated;
}

export const AuthProvider = ({ children }) => {
  const [currentUser, setCurrentUser] = useState(null);
  const [userProfile, setUserProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState(() => {
    try {
      if (localStorage.getItem(LIGHT_THEME_MIGRATION_KEY) !== 'true') {
        localStorage.setItem('zulora_theme', 'light');
        localStorage.setItem(LIGHT_THEME_MIGRATION_KEY, 'true');
        return 'light';
      }
      return localStorage.getItem('zulora_theme') || 'light';
    }
    catch { return 'light'; }
  });
  const [isUsageModalOpen, setIsUsageModalOpen] = useState(false);
  const [isPricingModalOpen, setIsPricingModalOpen] = useState(false);

  // Sync theme class to documentElement
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try { localStorage.setItem('zulora_theme', theme); }
    catch { /* The selected theme still applies for this session. */ }
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Reload user profile from Firestore / storage (bypasses 60s cache when invoked explicitly)
  const refreshProfile = useCallback(async (uid, userObj) => {
    if (!uid) return null;
    const fallback = createFallbackProfile(uid, userObj);
    try {
      const hydrated = await withTimeout((async () => {
        const profile = await firestoreService.getUserProfile(uid, userObj, { forceRefresh: true });
        return hydratePersistentUsage(uid, completeProfile(profile, fallback));
      })(), PROFILE_TIMEOUT_MS, 'User profile loading');
      const safeProfile = completeProfile(hydrated, fallback);
      setUserProfile(previous => {
        if (!previous || previous.uid !== uid) return safeProfile;
        const prevTokens = Number(previous.usage?.tokenUsed) || 0;
        const nextTokens = Number(safeProfile.usage?.tokenUsed) || 0;
        return {
          ...safeProfile,
          usage: {
            ...(safeProfile.usage || {}),
            tokenUsed: Math.max(prevTokens, nextTokens)
          }
        };
      });
      return safeProfile;
    } catch (error) {
      console.warn('Using a local fallback profile:', error);
      setUserProfile(fallback);
      return fallback;
    }
  }, []);

  const recordUsage = useCallback(async (type, serverTracked = false, estimatedTokens = undefined, skipActionLimit = false, liveServerUsage = null) => {
    if (!currentUser?.uid) return null;
    try {
      const profile = userProfile || {};
      await rateLimiter.record(currentUser.uid, type, firestoreService.getProfileLimits(profile)[type], estimatedTokens, {
        countAction: !skipActionLimit,
        tokenLimit: firestoreService.getProfileTokenLimit(profile)
      });

      if (liveServerUsage && typeof liveServerUsage === 'object' && Number.isFinite(Number(liveServerUsage.usedTokens))) {
        setUserProfile(previous => {
          const base = previous || createFallbackProfile(currentUser.uid, currentUser);
          const nextUsage = {
            ...(base.usage || {}),
            tokenUsed: Math.max(0, Number(liveServerUsage.usedTokens) || 0),
            ...(Number.isFinite(Number(liveServerUsage.chatCount)) ? { chatCount: Number(liveServerUsage.chatCount) } : {}),
            ...(liveServerUsage.resetAt ? { tokenResetAt: Date.parse(String(liveServerUsage.resetAt)) || base.usage?.tokenResetAt } : {}),
            ...(liveServerUsage.chatResetAt ? { chatResetAt: Date.parse(String(liveServerUsage.chatResetAt)) || base.usage?.chatResetAt } : {})
          };
          const updated = { ...base, usage: nextUsage };
          try { localStorage.setItem(`zulora_store_user_${currentUser.uid}`, JSON.stringify(updated)); } catch { /* ignore */ }
          return updated;
        });
      }

      if (serverTracked) {
        firestoreService.clearLocalUsage(currentUser.uid);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('zulora-usage-updated', { detail: liveServerUsage || null }));
        const refreshed = await refreshProfile(currentUser.uid, currentUser);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('zulora-usage-updated', { detail: liveServerUsage || null }));
        return refreshed;
      }
      const localProfile = firestoreService.recordLocalUsage(currentUser.uid, type, estimatedTokens);
      const hydrated = await hydratePersistentUsage(currentUser.uid, localProfile);
      if (hydrated) setUserProfile(hydrated);
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('zulora-usage-updated'));
      return hydrated;
    } catch (error) {
      console.warn('Could not update the usage display:', error.message);
      return null;
    }
  }, [currentUser, userProfile, refreshProfile]);

  // Resolve auth and a possible OAuth redirect before exposing protected tools.
  useEffect(() => {
    let active = true;
    let latestUid = null;
    let profiledUid = null;
    let authStateEventSeen = false;
    let redirectUser = null;
    let authStateUser = null;

    let resolveInitialAuth;
    const initialAuth = new Promise(resolve => { resolveInitialAuth = resolve; });

    const profileLoads = new Map();
    const loadProfile = user => {
      if (!user?.uid) return Promise.resolve(null);
      const fallback = createFallbackProfile(user.uid, user);
      setUserProfile(previous => previous?.uid === user.uid ? previous : fallback);
      if (profileLoads.has(user.uid)) return profileLoads.get(user.uid);
      if (profiledUid === user.uid) return Promise.resolve(fallback);
      profiledUid = user.uid;
      const profileLoad = withTimeout((async () => {
        const profile = await firestoreService.getUserProfile(user.uid, user);
        return hydratePersistentUsage(user.uid, completeProfile(profile, fallback));
      })(), PROFILE_TIMEOUT_MS, 'User profile loading').then(profile => {
        const safeProfile = completeProfile(profile, fallback);
        if (active && latestUid === user.uid) setUserProfile(safeProfile);
        return safeProfile;
      }).catch(error => {
        console.warn('Could not load the signed-in user profile; using safe defaults:', error);
        if (active && latestUid === user.uid) setUserProfile(fallback);
        return fallback;
      });
      profileLoads.set(user.uid, profileLoad);
      return profileLoad;
    };

    const applyUser = async user => {
      if (!active) return null;
      latestUid = user?.uid || null;
      setCurrentUser(user || null);
      if (user?.uid) { requestPushPermission(user.uid, db).catch(() => {}); }
      if (!user) {
        profiledUid = null;
        setUserProfile(null);
        return null;
      }
      return loadProfile(user);
    };

    let bootstrapFinished = false;
    const unsubscribe = authService.onAuthStateChange(async user => {
      try {
        if (!user && !authStateEventSeen && redirectUser) {
          authStateEventSeen = true;
          return;
        }
        authStateEventSeen = true;
        authStateUser = user || null;
        if (bootstrapFinished && !latestUid && !user) setLoading(true);
        await applyUser(user);
      } catch (error) {
        console.error('Could not apply the Firebase auth state:', error);
      } finally {
        resolveInitialAuth(user || null);
        if (active && bootstrapFinished && latestUid === (user?.uid || null)) setLoading(false);
      }
    }, error => {
      try {
        console.error('Firebase auth state listener failed:', error);
        if (active) {
          latestUid = null;
          profiledUid = null;
          setCurrentUser(null);
          setUserProfile(null);
          if (bootstrapFinished) setLoading(false);
        }
      } finally {
        resolveInitialAuth(null);
      }
    });

    const redirectResult = withTimeout(authService.checkRedirectResult(), AUTH_BOOTSTRAP_TIMEOUT_MS, 'Google sign-in redirect')
      .then(async user => {
        if (user && active) {
          redirectUser = user;
          if (latestUid !== user.uid || !profileLoads.has(user.uid)) void applyUser(user);
        }
      })
      .catch(error => {
        console.warn('Could not complete Google sign-in redirect:', error);
      });

    // Never block app shell behind a multi-second profile waterfall once initialAuth fires
    let resolvedUidForSnapshot = null;
    const finishBootstrap = async () => {
      try {
        const authUser = await withTimeout(initialAuth, AUTH_BOOTSTRAP_TIMEOUT_MS, 'Firebase auth initialization');
        const resolvedUser = redirectUser || authUser || authStateUser;
        if (active) {
          bootstrapFinished = true;
          setLoading(false);
        }
        if (active && resolvedUser?.uid) {
          resolvedUidForSnapshot = resolvedUser.uid;
          void loadProfile(resolvedUser);
        }
      } catch (error) {
        console.warn('Firebase auth initialization did not finish normally:', error);
        if (active) {
          bootstrapFinished = true;
          setLoading(false);
        }
      }
    };
    finishBootstrap();

    return () => {
      active = false;
      unsubscribe();
      void resolvedUidForSnapshot;
    };
  }, []);

  const signInWithGoogle = async () => {
    setLoading(true);
    try {
      const result = await authService.signInWithGoogle();
      if (result.success && result.user) {
        setCurrentUser(result.user);
        await refreshProfile(result.user.uid, result.user);
      }
      return result;
    } catch (error) {
      console.error('Google sign-in failed:', error);
      return { success: false, error: error?.message || 'Google sign-in failed.', code: error?.code };
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    await authService.signOut();
    setCurrentUser(null);
    setUserProfile(null);
  };

  const checkUsage = async (type, options = {}) => {
    if (!currentUser) return { allowed: false, error: 'User not signed in' };
    if (userProfile?.blocked || currentUser?.blocked) {
      return { allowed: false, blocked: true, error: 'Your account has been suspended by an administrator.' };
    }
    const result = await firestoreService.checkUsageAllowance(currentUser.uid, type, options);
    // Automatically trigger usage limits modal if limit reached
    if (!result.allowed) {
      setIsUsageModalOpen(true);
    }
    return result;
  };

  useEffect(() => {
    if (!currentUser?.uid) return undefined;
    const key = `zulora_store_user_${currentUser.uid}`;
    const syncFromStorage = event => {
      if (event.key !== key || !event.newValue) return;
      try { setUserProfile(JSON.parse(event.newValue)); }
      catch { /* ignore malformed tab-local profile data */ }
    };
    window.addEventListener('storage', syncFromStorage);

    // Live Firestore snapshot so Admin Pro approval & token updates appear immediately without reload
    const userDocRef = doc(db, 'users', currentUser.uid);
    let lastSnapshotSig = '';
    const unsubscribeDoc = onSnapshot(
      userDocRef,
      snap => {
        if (!snap.exists()) return;
        const remote = snap.data() || {};
        const sig = JSON.stringify([
          remote.planTier || '',
          remote.tier || '',
          Boolean(remote.isPro),
          Number(remote.usage?.tokenUsed) || 0,
          Number(remote.usage?.chatCount) || 0,
          Number(remote.planUpdatedAt) || 0
        ]);
        const changed = sig !== lastSnapshotSig;
        lastSnapshotSig = sig;
        setUserProfile(previous => {
          const base = previous || createFallbackProfile(currentUser.uid, currentUser);
          return {
            ...base,
            ...remote,
            uid: currentUser.uid,
            usage: {
              ...(base.usage || {}),
              ...(remote.usage || {}),
              tokenUsed: Math.max(Number(base.usage?.tokenUsed) || 0, Number(remote.usage?.tokenUsed) || 0)
            }
          };
        });
        if (changed) {
          window.dispatchEvent(new CustomEvent('zulora-usage-updated'));
        }
      },
      () => { /* ignore transient offline errors */ }
    );

    return () => {
      window.removeEventListener('storage', syncFromStorage);
      unsubscribeDoc();
    };
  }, [currentUser?.uid]);

  const tierCandidates = [userProfile?.planTier, userProfile?.tier, userProfile?.subscriptionTier, userProfile?.usage?.tier]
    .map(value => String(value || '').toLowerCase().replace(/[ _-]/g, ''));
  const hasUltraTier = tierCandidates.some(t => t.includes('ultra'));
  const hasProTier = tierCandidates.some(t => t.includes('pro')) || userProfile?.isPro === true;
  const currentTier = hasUltraTier
    ? TIERS.ULTRA
    : hasProTier ? TIERS.PRO : TIERS.FREE;
  const isPro = currentTier !== TIERS.FREE;
  const currentLimits = firestoreService.getProfileLimits(userProfile || {});

  const value = {
    currentUser,
    user: currentUser,
    isAuthenticated: Boolean(currentUser?.uid),
    userProfile,
    loading,
    tier: currentTier,
    limits: currentLimits,
    usage: userProfile?.usage || { chatCount: 0, imageCount: 0, videoCount: 0 },
    theme,
    toggleTheme,
    signInWithGoogle,
    logout,
    refreshProfile: () => refreshProfile(currentUser?.uid, currentUser),
    isPro,
    checkUsage,
    recordUsage,
    isUsageModalOpen,
    setIsUsageModalOpen,
    isPricingModalOpen,
    setIsPricingModalOpen
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  return useContext(AuthContext) || SAFE_AUTH_CONTEXT;
};

export default AuthContext;
