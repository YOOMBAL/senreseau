import React, { useState } from 'react';
import { CheckCircle2, Lock, ShieldCheck, UserCheck, WifiOff } from 'lucide-react';
import { apiClient } from '../api/client';
import { AUTH_ROLE_LABELS, CDP_CHARTER_TEXT } from '../domain/constants';
import type { AuthRole, UserSession } from '../domain/types';

interface AuthModalProps {
  open: boolean;
  session: UserSession | null;
  deviceId: string;
  backendReachable: boolean;
  allowOfflineDemo?: boolean;
  onAuthenticated: (session: UserSession) => void;
  onLogout?: () => void;
  onClose?: () => void;
}

const LOCAL_PROFILES: { username: string; fullName: string; role: AuthRole }[] = [
  { username: 'agent.dakar', fullName: 'Agent Départ Dakar', role: 'AGENT_DEPART' },
  { username: 'agent.poste.dkr', fullName: 'Agent Poste Dakar', role: 'AGENT_POSTE' },
  { username: 'sup.n1', fullName: 'SUP-01 · Mamadou Diop (PROQUELEC)', role: 'SUPERVISEUR_N1' },
  { username: 'controleur.senelec', fullName: 'Contrôleur N2/N3 (Senelec)', role: 'CONTROLEUR_SENELEC' },
  { username: 'lecteur.copil', fullName: 'Lecteur COPIL / Direction', role: 'LECTEUR_COPIL' },
  { username: 'admin.sig', fullName: 'Administrateur SIG / DSI', role: 'ADMIN_SIG' },
];

export function AuthModal({ open, session, deviceId, backendReachable, allowOfflineDemo = true, onAuthenticated, onLogout, onClose }: AuthModalProps) {
  const [username, setUsername] = useState(session?.username || (allowOfflineDemo ? 'admin.sig' : ''));
  const [password, setPassword] = useState('');
  const [charterChecked, setCharterChecked] = useState(Boolean(session?.charterAccepted));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPwForm, setShowPwForm] = useState(Boolean(session?.mustChangePassword));
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');

  if (!open) return null;

  const handleBackendLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!charterChecked) {
      setError('Vous devez lire et signer la charte de confidentialité CDP Sénégal (§6.4).');
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.login(username.trim(), password, deviceId);
      let charterAt = res.user.charterAcceptedAt;
      if (!res.user.charterAccepted) {
        const ch = await apiClient.acceptCharter(res.token);
        charterAt = ch.charterAcceptedAt;
      }
      onAuthenticated({
        ...res.user,
        token: res.token,
        charterAccepted: true,
        charterAcceptedAt: charterAt,
        mode: 'BACKEND',
        deviceId,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleOfflineLocal = () => {
    setError('');
    if (!charterChecked) {
      setError('Signature de la charte CDP obligatoire même en mode hors-ligne.');
      return;
    }
    const profile = LOCAL_PROFILES.find((p) => p.username === username.trim()) || LOCAL_PROFILES[4];
    onAuthenticated({
      username: profile.username,
      fullName: profile.fullName,
      role: profile.role,
      delegation: profile.role.startsWith('AGENT') ? 'Dakar' : 'ALL',
      token: null,
      charterAccepted: true,
      charterAcceptedAt: new Date().toISOString(),
      mode: 'OFFLINE_LOCAL',
      deviceId,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden sl-card">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between sl-header">
          <div>
            <h2 className="font-extrabold text-base flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-400" />
              Connexion nominative — RGCS Senelec
            </h2>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Terminal : <span className="font-mono">{deviceId}</span> · RBAC & conformité CDP Sénégal (§6.4)
            </p>
          </div>
          {session && onClose && (
            <button type="button" onClick={onClose} className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700">
              Fermer
            </button>
          )}
        </div>

        <form onSubmit={handleBackendLogin} className="p-5 space-y-4">
          {allowOfflineDemo && (
            <div className="flex flex-wrap gap-1.5">
              {LOCAL_PROFILES.map((p) => (
                <button
                  key={p.username}
                  type="button"
                  onClick={() => setUsername(p.username)}
                  className={`text-[11px] px-2.5 py-1 rounded-full border font-semibold ${
                    username === p.username ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 text-slate-700 border-slate-300'
                  }`}
                  title={AUTH_ROLE_LABELS[p.role]}
                >
                  {p.username}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Compte nominatif</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Mot de passe serveur</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Saisir le mot de passe"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 space-y-2">
            <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Charte de confidentialité (signature obligatoire)
            </div>
            <pre className="text-[11px] text-slate-700 whitespace-pre-wrap font-sans leading-relaxed max-h-32 overflow-y-auto">
              {CDP_CHARTER_TEXT}
            </pre>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={charterChecked}
                onChange={(e) => setCharterChecked(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600"
              />
              J’accepte et je signe électroniquement cette charte nominative.
            </label>
          </div>

          {error && <div className="text-xs font-bold text-red-700 bg-red-50 border border-red-300 rounded-lg px-3 py-2">{error}</div>}

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="submit"
              disabled={loading || !backendReachable}
              className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 sl-primary-btn"
            >
              <UserCheck className="w-4 h-4" />
              {loading ? 'Authentification…' : backendReachable ? 'Connexion API sécurisée (JWT)' : 'API hors ligne'}
            </button>
            {allowOfflineDemo && (
              <button
                type="button"
                onClick={handleOfflineLocal}
                className="py-2.5 px-4 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                {backendReachable ? <CheckCircle2 className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
                Session hors-ligne locale
              </button>
            )}
            {session?.token && onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="py-2.5 px-3 rounded-xl border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold"
              >
                Déconnexion
              </button>
            )}
          </div>
          <p className="text-[10px] text-slate-500">
            En environnement sandbox local, le mot de passe est défini par la variable serveur <code className="font-mono">RGCS_DEMO_PASSWORD</code>. Désactivé en production (<code className="font-mono">RGCS_ALLOW_DEMO_USERS=false</code>).
          </p>
        </form>

        {session?.token && (
          <div className="px-5 pb-5 border-t border-slate-200 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-slate-700">
                Rotation du mot de passe ({session.username})
                {session.mustChangePassword && (
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">Changement requis</span>
                )}
              </span>
              <button type="button" onClick={() => setShowPwForm((v) => !v)} className="text-[11px] font-bold text-blue-700 underline">
                {showPwForm ? 'Masquer' : 'Modifier mon mot de passe'}
              </button>
            </div>
            {(showPwForm || session.mustChangePassword) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} placeholder="Mot de passe actuel" className="px-2.5 py-1.5 rounded border border-slate-300 text-xs" />
                <input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="Nouveau (≥8 car.)" className="px-2.5 py-1.5 rounded border border-slate-300 text-xs" />
                <button
                  type="button"
                  disabled={loading || !curPw || newPw.length < 8}
                  onClick={async () => {
                    setError(''); setPwMsg(''); setLoading(true);
                    try {
                      await apiClient.changePassword(session.token!, curPw, newPw);
                      setCurPw(''); setNewPw(''); setShowPwForm(false);
                      setPwMsg('Mot de passe mis à jour avec succès.');
                      onAuthenticated({ ...session, mustChangePassword: false });
                    } catch (e) {
                      setError((e as Error).message);
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-40"
                >
                  Valider
                </button>
              </div>
            )}
            {pwMsg && <div className="text-xs font-bold text-emerald-700">{pwMsg}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
