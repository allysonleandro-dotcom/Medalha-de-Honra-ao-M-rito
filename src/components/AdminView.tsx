import {
  AlertTriangle,
  KeyRound,
  Lock,
  LogOut,
  MessageCircle,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { CredenciamentoState, GuestType } from '../types.ts';
import { formatDateTime, matchesTokens } from '../utils/formatters.ts';

interface AdminViewProps {
  state: CredenciamentoState;
  adminToken: string | null;
  onAdminTokenChange: (token: string | null) => void;
  isFirebaseAdmin: boolean;
  userEmail: string | null;
  onUndoCheckin: (guestType: GuestType, id: string) => Promise<void>;
  onCheckin: (guestType: GuestType, id: string) => Promise<void>;
  onDeleteExtra: (guestType: GuestType, id: string) => Promise<void>;
  onResetAll: () => Promise<void>;
  onSeedOfficial?: () => Promise<void>;
  onOpenPrint: () => void;
  onOpenWhatsApp: () => void;
}

interface AdminAuthStatus {
  configured: boolean;
  authenticated: boolean;
  usesEnv: boolean;
}

export function AdminView({
  state,
  adminToken,
  onAdminTokenChange,
  isFirebaseAdmin,
  userEmail,
  onUndoCheckin,
  onCheckin,
  onDeleteExtra,
  onResetAll,
  onSeedOfficial,
  onOpenPrint,
  onOpenWhatsApp,
}: AdminViewProps) {
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [tab, setTab] = useState<GuestType>('agraciado');
  const [search, setSearch] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);

  const fetchAuthStatus = useCallback(
    async (tokenOverride?: string | null) => {
      const effectiveToken = tokenOverride !== undefined ? tokenOverride : adminToken;
      try {
        const res = await fetch('/api/admin/status', {
          headers: effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {},
        });
        if (!res.ok) throw new Error('Falha ao verificar acesso administrativo.');
        const data = (await res.json()) as AdminAuthStatus;
        setAuthStatus(data);
        if (!data.authenticated && effectiveToken) {
          onAdminTokenChange(null);
        }
      } catch (err) {
        setAuthError(
          err instanceof Error ? err.message : 'Não foi possível verificar o servidor.'
        );
      } finally {
        setStatusLoading(false);
      }
    },
    [adminToken, onAdminTokenChange]
  );

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  const handleClaimPassword = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (password.trim().length < 6) {
      setAuthError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('As senhas digitadas não coincidem.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        token?: string;
        configured?: boolean;
        authenticated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Não foi possível definir a senha.');
        await fetchAuthStatus(null);
        return;
      }
      setPassword('');
      setConfirmPassword('');
      onAdminTokenChange(data.token);
      setAuthStatus({ configured: true, authenticated: true, usesEnv: false });
    } catch {
      setAuthError('Erro de conexão ao salvar a senha.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!password) {
      setAuthError('Digite a senha do administrador.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        token?: string;
        configured?: boolean;
        authenticated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Senha incorreta.');
        return;
      }
      setPassword('');
      onAdminTokenChange(data.token);
      setAuthStatus((prev) => ({
        configured: true,
        authenticated: true,
        usesEnv: prev?.usesEnv ?? false,
      }));
    } catch {
      setAuthError('Erro de conexão ao autenticar.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
      });
    } catch {
      // Ignore network errors on logout
    }
    onAdminTokenChange(null);
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
  };

  const filteredAgraciados = useMemo(
    () =>
      state.agraciados.filter((g) =>
        matchesTokens([g.name, g.indicanteName, g.indicanteRole, g.representativeName], search)
      ),
    [state.agraciados, search]
  );

  const filteredIndicantes = useMemo(
    () =>
      state.indicantes.filter((i) =>
        matchesTokens([i.name, i.role, i.partyState, ...i.agraciadoNames], search)
      ),
    [state.indicantes, search]
  );

  const handleConfirmReset = async () => {
    setBusy(true);
    try {
      await onResetAll();
      setConfirmReset(false);
    } finally {
      setBusy(false);
    }
  };

  if (statusLoading) {
    return (
      <main className="max-w-md mx-auto px-4 py-16 text-center text-sm text-slate-600">
        Verificando acesso administrativo...
      </main>
    );
  }

  if (!authStatus?.authenticated) {
    const isClaimMode = authStatus ? !authStatus.configured : false;

    return (
      <main className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#007A33]/10 text-[#007A33] flex items-center justify-center shrink-0">
              {isClaimMode ? <KeyRound className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-slate-900">
                {isClaimMode
                  ? 'Definir Senha do Administrador'
                  : 'Acesso Restrito · Administração'}
              </h1>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {isClaimMode
                  ? 'Primeiro acesso administrativo: crie uma senha para proteger a opção de zerar check-ins e gerenciar a lista oficial.'
                  : 'Informe a senha de administrador para gerenciar registros oficiais ou zerar os check-ins.'}
              </p>
            </div>
          </div>

          {authError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3.5 py-2.5">
              {authError}
            </div>
          )}

          {isClaimMode ? (
            <form onSubmit={handleClaimPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Nova senha (mínimo 6 caracteres)
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  placeholder="Digite a senha do administrador"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#007A33]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Confirmar senha
                </label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  placeholder="Repita a senha"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#007A33]"
                />
              </div>

              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 text-sm font-semibold bg-[#007A33] hover:bg-[#006128] text-white rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {authBusy ? 'Salvando...' : 'Salvar Senha e Entrar'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Senha do Administrador
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  placeholder="Digite a senha"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#007A33]"
                />
              </div>

              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 text-sm font-semibold bg-[#007A33] hover:bg-[#006128] text-white rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {authBusy ? 'Verificando...' : 'Entrar na Administração'}
              </button>
            </form>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {!isFirebaseAdmin && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              Conta Google atual ({userEmail || 'não identificada'}) com perfil de recepcionista.
            </p>
            <p className="mt-0.5 text-amber-800">
              Para zerar todos os check-ins ou inicializar a lista oficial no banco de dados
              compartilhado, entre com a conta Google principal da organização.
            </p>
          </div>
        </div>
      )}

      {/* Top Action Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-lg font-bold text-slate-900">
              Administração do Credenciamento
            </h1>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#007A33]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Autenticado</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            <span className="tabular-nums">
              Última atualização: {formatDateTime(state.lastUpdated)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenPrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#007A33] hover:bg-[#006128] text-white rounded-lg transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimir Agraciados Presentes</span>
          </button>

          <button
            type="button"
            onClick={onOpenWhatsApp}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <MessageCircle className="w-3.5 h-3.5 text-[#128C7E]" />
            <span>Enviar no WhatsApp</span>
          </button>

          {state.agraciados.length === 0 && isFirebaseAdmin && onSeedOfficial && (
            <button
              type="button"
              onClick={onSeedOfficial}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors cursor-pointer"
            >
              <span>Inicializar Lista Oficial (Zerada)</span>
            </button>
          )}

          {isFirebaseAdmin && (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Zerar Check-ins</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleAdminLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            title="Bloquear acesso de administrador"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Bloquear Admin</span>
          </button>
        </div>
      </div>

      {/* Filter & Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('agraciado')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors tabular-nums cursor-pointer ${
                tab === 'agraciado'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Agraciados ({state.agraciados.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('indicante')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors tabular-nums cursor-pointer ${
                tab === 'indicante'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Indicantes ({state.indicantes.length})
            </button>
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar tabela..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#007A33]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          {tab === 'agraciado' ? (
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">Agraciado</th>
                  <th className="py-3 px-4">Indicante</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Posto / Horário</th>
                  <th className="py-3 px-4">Representante / Obs.</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAgraciados.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {g.name}
                      {g.isExtra && (
                        <span className="ml-2 text-xs font-semibold text-amber-700">· Extra</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">{g.indicanteName}</div>
                      <div>
                        {g.indicanteRole}
                        {g.indicantePartyState ? ` (${g.indicantePartyState})` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {g.checkedIn ? (
                        <span className="font-semibold text-[#007A33]">Credenciado</span>
                      ) : (
                        <span className="text-slate-400">Pendente</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                      {g.checkedIn ? `${g.posto} · ${formatDateTime(g.checkedInAt)}` : '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {g.representativeName || g.notes ? (
                        <>
                          {g.representativeName && <div>Rep.: {g.representativeName}</div>}
                          {g.notes && <div className="text-slate-400">{g.notes}</div>}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {g.checkedIn ? (
                          <button
                            type="button"
                            onClick={() => onUndoCheckin('agraciado', g.id)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-red-700 border border-slate-200 rounded-md hover:bg-red-50 cursor-pointer"
                          >
                            Desfazer
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onCheckin('agraciado', g.id)}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-[#007A33] hover:bg-[#006128] rounded-md cursor-pointer"
                          >
                            Check-in
                          </button>
                        )}
                        {g.isExtra && isFirebaseAdmin && (
                          <button
                            type="button"
                            onClick={() => onDeleteExtra('agraciado', g.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
                            title="Remover inclusão extra"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">Indicante</th>
                  <th className="py-3 px-4">Cargo / Partido</th>
                  <th className="py-3 px-4">Agraciado(s)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Posto / Horário</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredIndicantes.map((i) => (
                  <tr key={i.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {i.name}
                      {i.isExtra && (
                        <span className="ml-2 text-xs font-semibold text-amber-700">· Extra</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>{i.role}</div>
                      <div className="text-slate-400">{i.partyState}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                      {i.agraciadoNames.length ? i.agraciadoNames.join('; ') : '—'}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {i.checkedIn ? (
                        <span className="font-semibold text-[#007A33]">Credenciado</span>
                      ) : (
                        <span className="text-slate-400">Pendente</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                      {i.checkedIn ? `${i.posto} · ${formatDateTime(i.checkedInAt)}` : '—'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {i.checkedIn ? (
                          <button
                            type="button"
                            onClick={() => onUndoCheckin('indicante', i.id)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-red-700 border border-slate-200 rounded-md hover:bg-red-50 cursor-pointer"
                          >
                            Desfazer
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onCheckin('indicante', i.id)}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-[#0B4A3E] hover:bg-[#083B31] rounded-md cursor-pointer"
                          >
                            Check-in
                          </button>
                        )}
                        {i.isExtra && isFirebaseAdmin && (
                          <button
                            type="button"
                            onClick={() => onDeleteExtra('indicante', i.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
                            title="Remover inclusão extra"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Confirm Reset Modal */}
      {confirmReset && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-red-50 text-red-600 rounded-lg shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Zerar todos os check-ins?
                </h3>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Esta ação apagará todos os registros de presença, horários e observações em tempo
                  real para todos os recepcionistas, restaurando a lista oficial zerada (40
                  agraciados e 29 indicantes).
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                disabled={busy}
                className="px-4 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                disabled={busy}
                className="px-4 py-2 text-xs sm:text-sm font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer"
              >
                {busy ? 'Zerando...' : 'Confirmar e Zerar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
