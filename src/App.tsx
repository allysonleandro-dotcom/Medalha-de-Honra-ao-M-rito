/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { AlertTriangle, Award, CheckCircle2, LogIn } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminView } from './components/AdminView.tsx';
import { CheckinWorkspace } from './components/CheckinWorkspace.tsx';
import { DashboardPanel } from './components/DashboardPanel.tsx';
import { HeaderBar } from './components/HeaderBar.tsx';
import { PrintModal } from './components/PrintModal.tsx';
import { PrintSheet } from './components/PrintSheet.tsx';
import { SelectionScreen } from './components/SelectionScreen.tsx';
import { WhatsAppModal } from './components/WhatsAppModal.tsx';
import { buildInitialState, DEFAULT_POSTOS, EVENT_META } from './data/seedData.ts';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase.ts';
import type {
  AgraciadoRecord,
  CheckinLogEntry,
  CredenciamentoState,
  GuestType,
  IndicanteRecord,
  ScreenMode,
} from './types.ts';

const EVENT_ID = 'medalha-2026';
const PRIMARY_ADMIN_EMAIL = 'allyson.leandro@gmail.com';

function normalizePosto(posto: string | null | undefined): string | null {
  if (!posto) return null;
  if (posto === 'Plenário Ulisses Guimarães') return 'Plenário Ulysses Guimarães';
  return posto;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authActionBusy, setAuthActionBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAdminDocMember, setIsAdminDocMember] = useState(false);

  const [agraciados, setAgraciados] = useState<AgraciadoRecord[]>([]);
  const [indicantes, setIndicantes] = useState<IndicanteRecord[]>([]);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [configSeeded, setConfigSeeded] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>(new Date().toISOString());
  const [dataLoading, setDataLoading] = useState(true);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [screen, setScreen] = useState<ScreenMode>('select');
  const [activeRole, setActiveRole] = useState<GuestType>('agraciado');
  const [activePosto, setActivePosto] = useState<string>('Plenário Ulysses Guimarães');

  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [isPrintOpen, setIsPrintOpen] = useState(false);
  const [isWhatsAppOpen, setIsWhatsAppOpen] = useState(false);
  const [printSortBy, setPrintSortBy] = useState<'name' | 'arrival'>('arrival');
  const [toast, setToast] = useState<string | null>(null);

  const seedingAttemptedRef = useRef(false);

  if (fatalError) {
    throw fatalError;
  }

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  const isFirebaseAdmin = Boolean(
    user &&
      user.emailVerified &&
      (user.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL || isAdminDocMember)
  );

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);
      seedingAttemptedRef.current = false;

      if (nextUser) {
        try {
          const adminDoc = await getDoc(doc(db, 'admins', nextUser.uid));
          setIsAdminDocMember(adminDoc.exists());
        } catch {
          setIsAdminDocMember(false);
        }
      } else {
        setIsAdminDocMember(false);
        setAgraciados([]);
        setIndicantes([]);
        setConfigLoaded(false);
        setConfigSeeded(false);
        setDataLoading(false);
        setAdminToken(null);
      }

      setAuthLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const reportFirestoreError = useCallback(
    (err: unknown, op: OperationType, path: string) => {
      try {
        handleFirestoreError(err, op, path);
      } catch (wrapped) {
        setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
    []
  );

  const seedOfficialDatabase = useCallback(
    async (uid: string) => {
      const initial = buildInitialState();
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);

      for (const g of initial.agraciados) {
        batch.set(doc(db, 'agraciados', g.id), {
          id: g.id,
          eventId: EVENT_ID,
          name: g.name,
          indicanteName: g.indicanteName,
          indicanteRole: g.indicanteRole,
          indicantePartyState: g.indicantePartyState,
          isInMemoriam: Boolean(g.isInMemoriam),
          isInstitution: Boolean(g.isInstitution),
          checkedIn: false,
          checkedInAt: null,
          posto: null,
          representativeName: '',
          notes: '',
          isExtra: false,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      }

      for (const i of initial.indicantes) {
        batch.set(doc(db, 'indicantes', i.id), {
          id: i.id,
          eventId: EVENT_ID,
          name: i.name,
          role: i.role,
          partyState: i.partyState,
          category: i.category,
          agraciadoNames: i.agraciadoNames,
          checkedIn: false,
          checkedInAt: null,
          posto: null,
          representativeName: '',
          notes: '',
          isExtra: false,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      }

      batch.set(doc(db, 'config', 'event'), {
        eventId: EVENT_ID,
        lastUpdated: nowIso,
        seeded: true,
        updatedBy: uid,
      });

      await batch.commit();
    },
    []
  );

  // Subscribe to real-time Firestore collections when signed in
  useEffect(() => {
    if (!user) return;
    if (!user.emailVerified) return;

    setDataLoading(true);
    let agrLoaded = false;
    let indLoaded = false;
    let cfgLoaded = false;

    const markLoaded = () => {
      if (agrLoaded && indLoaded && cfgLoaded) {
        setDataLoading(false);
      }
    };

    const qAgraciados = query(
      collection(db, 'agraciados'),
      where('eventId', '==', EVENT_ID)
    );
    const unsubAgraciados = onSnapshot(
      qAgraciados,
      (snapshot) => {
        const items: AgraciadoRecord[] = snapshot.docs
          .map((d) => {
            const data = d.data();
            return {
              id: String(data.id || d.id),
              name: String(data.name || ''),
              indicanteName: String(data.indicanteName || ''),
              indicanteRole: String(data.indicanteRole || ''),
              indicantePartyState: String(data.indicantePartyState || ''),
              isInMemoriam: Boolean(data.isInMemoriam),
              isInstitution: Boolean(data.isInstitution),
              checkedIn: Boolean(data.checkedIn),
              checkedInAt: typeof data.checkedInAt === 'string' ? data.checkedInAt : null,
              posto: normalizePosto(typeof data.posto === 'string' ? data.posto : null),
              representativeName: String(data.representativeName || ''),
              notes: String(data.notes || ''),
              isExtra: Boolean(data.isExtra),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

        setAgraciados(items);
        agrLoaded = true;
        markLoaded();
      },
      (err) => reportFirestoreError(err, OperationType.LIST, 'agraciados')
    );

    const qIndicantes = query(
      collection(db, 'indicantes'),
      where('eventId', '==', EVENT_ID)
    );
    const unsubIndicantes = onSnapshot(
      qIndicantes,
      (snapshot) => {
        const items: IndicanteRecord[] = snapshot.docs
          .map((d) => {
            const data = d.data();
            const category: IndicanteRecord['category'] =
              data.category === 'Mesa Diretora' ? 'Mesa Diretora' : 'Liderança';
            return {
              id: String(data.id || d.id),
              name: String(data.name || ''),
              role: String(data.role || ''),
              partyState: String(data.partyState || ''),
              category,
              agraciadoNames: Array.isArray(data.agraciadoNames)
                ? data.agraciadoNames.map(String)
                : [],
              checkedIn: Boolean(data.checkedIn),
              checkedInAt: typeof data.checkedInAt === 'string' ? data.checkedInAt : null,
              posto: normalizePosto(typeof data.posto === 'string' ? data.posto : null),
              representativeName: String(data.representativeName || ''),
              notes: String(data.notes || ''),
              isExtra: Boolean(data.isExtra),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

        setIndicantes(items);
        indLoaded = true;
        markLoaded();
      },
      (err) => reportFirestoreError(err, OperationType.LIST, 'indicantes')
    );

    const unsubConfig = onSnapshot(
      doc(db, 'config', 'event'),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setConfigSeeded(Boolean(data.seeded));
          if (typeof data.lastUpdated === 'string') {
            setLastUpdated(data.lastUpdated);
          }
        } else {
          setConfigSeeded(false);
        }
        setConfigLoaded(true);
        cfgLoaded = true;
        markLoaded();
      },
      (err) => reportFirestoreError(err, OperationType.GET, 'config/event')
    );

    return () => {
      unsubAgraciados();
      unsubIndicantes();
      unsubConfig();
    };
  }, [user, reportFirestoreError]);

  // Auto-seed official list (with 0 check-ins) on very first Admin load if empty
  useEffect(() => {
    if (!user || !isFirebaseAdmin || dataLoading || !configLoaded) return;
    if (seedingAttemptedRef.current) return;

    if (!configSeeded || agraciados.length === 0) {
      seedingAttemptedRef.current = true;
      seedOfficialDatabase(user.uid)
        .then(() => {
          showToast('Lista oficial inicializada com check-ins zerados.');
        })
        .catch((err) => {
          reportFirestoreError(err, OperationType.WRITE, 'agraciados');
        });
    }
  }, [
    user,
    isFirebaseAdmin,
    dataLoading,
    configLoaded,
    configSeeded,
    agraciados.length,
    seedOfficialDatabase,
    showToast,
    reportFirestoreError,
  ]);

  const logs = useMemo<CheckinLogEntry[]>(() => {
    const entries: CheckinLogEntry[] = [];

    for (const g of agraciados) {
      if (g.checkedIn && g.checkedInAt) {
        entries.push({
          id: `log-agr-${g.id}`,
          guestId: g.id,
          guestType: 'agraciado',
          name: g.name,
          subtitle: `${g.indicanteName}${g.indicantePartyState ? ` (${g.indicantePartyState})` : ''}`,
          posto: g.posto || 'Plenário Ulysses Guimarães',
          checkedInAt: g.checkedInAt,
          isExtra: g.isExtra,
          representativeName: g.representativeName,
        });
      }
    }

    for (const i of indicantes) {
      if (i.checkedIn && i.checkedInAt) {
        entries.push({
          id: `log-ind-${i.id}`,
          guestId: i.id,
          guestType: 'indicante',
          name: i.name,
          subtitle: `${i.role}${i.partyState ? ` · ${i.partyState}` : ''}`,
          posto: i.posto || 'Plenário Ulysses Guimarães',
          checkedInAt: i.checkedInAt,
          isExtra: i.isExtra,
          representativeName: i.representativeName,
        });
      }
    }

    return entries.sort(
      (a, b) => new Date(b.checkedInAt).getTime() - new Date(a.checkedInAt).getTime()
    );
  }, [agraciados, indicantes]);

  const state = useMemo<CredenciamentoState>(
    () => ({
      event: EVENT_META,
      agraciados,
      indicantes,
      logs,
      postos: DEFAULT_POSTOS,
      spreadsheetPath: '',
      lastUpdated,
    }),
    [agraciados, indicantes, logs, lastUpdated]
  );

  const handleSignIn = async () => {
    setAuthError(null);
    setAuthActionBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Login cancelado antes da conclusão.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('O navegador bloqueou a janela de login. Permita pop-ups e tente novamente.');
      } else {
        setAuthError('Não foi possível entrar com a conta Google. Tente novamente.');
      }
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAdminToken(null);
    await signOut(auth);
  };

  const handleSelectRole = (role: GuestType) => {
    setActiveRole(role);
    setScreen('checkin');
  };

  const handleCheckin = async (
    guestType: GuestType,
    id: string,
    representativeName?: string,
    notes?: string
  ) => {
    if (!user) return;
    const nowIso = new Date().toISOString();
    const collectionName = guestType === 'agraciado' ? 'agraciados' : 'indicantes';

    const updatePayload: Record<string, unknown> = {
      checkedIn: true,
      checkedInAt: nowIso,
      posto: activePosto,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    if (typeof representativeName === 'string') {
      updatePayload.representativeName = representativeName.trim();
    }
    if (typeof notes === 'string') {
      updatePayload.notes = notes.trim();
    }

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, collectionName, id), updatePayload);
      batch.update(doc(db, 'config', 'event'), {
        lastUpdated: nowIso,
        updatedBy: user.uid,
      });
      await batch.commit();
      showToast('Check-in confirmado e sincronizado em tempo real.');
    } catch (err) {
      reportFirestoreError(err, OperationType.UPDATE, `${collectionName}/${id}`);
    }
  };

  const handleUndoCheckin = async (guestType: GuestType, id: string) => {
    if (!user) return;
    const nowIso = new Date().toISOString();
    const collectionName = guestType === 'agraciado' ? 'agraciados' : 'indicantes';

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, collectionName, id), {
        checkedIn: false,
        checkedInAt: null,
        posto: null,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
      batch.update(doc(db, 'config', 'event'), {
        lastUpdated: nowIso,
        updatedBy: user.uid,
      });
      await batch.commit();
      showToast('Check-in desfeito em tempo real.');
    } catch (err) {
      reportFirestoreError(err, OperationType.UPDATE, `${collectionName}/${id}`);
    }
  };

  const handleUpdateGuest = async (
    guestType: GuestType,
    id: string,
    representativeName: string,
    notes: string
  ) => {
    if (!user) return;
    const nowIso = new Date().toISOString();
    const collectionName = guestType === 'agraciado' ? 'agraciados' : 'indicantes';

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, collectionName, id), {
        representativeName: representativeName.trim(),
        notes: notes.trim(),
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
      batch.update(doc(db, 'config', 'event'), {
        lastUpdated: nowIso,
        updatedBy: user.uid,
      });
      await batch.commit();
      showToast('Dados atualizados em tempo real.');
    } catch (err) {
      reportFirestoreError(err, OperationType.UPDATE, `${collectionName}/${id}`);
    }
  };

  const handleDeleteExtra = async (guestType: GuestType, id: string) => {
    if (!user || !isFirebaseAdmin) return;
    const nowIso = new Date().toISOString();
    const collectionName = guestType === 'agraciado' ? 'agraciados' : 'indicantes';

    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, collectionName, id));
      batch.update(doc(db, 'config', 'event'), {
        lastUpdated: nowIso,
        updatedBy: user.uid,
      });
      await batch.commit();
      showToast('Registro extra removido.');
    } catch (err) {
      reportFirestoreError(err, OperationType.DELETE, `${collectionName}/${id}`);
    }
  };

  const handleResetAll = async () => {
    if (!user || !isFirebaseAdmin) return;
    const initial = buildInitialState();
    const nowIso = new Date().toISOString();

    try {
      const batch = writeBatch(db);

      for (const existing of agraciados) {
        if (existing.isExtra) {
          batch.delete(doc(db, 'agraciados', existing.id));
        }
      }
      for (const existing of indicantes) {
        if (existing.isExtra) {
          batch.delete(doc(db, 'indicantes', existing.id));
        }
      }

      for (const g of initial.agraciados) {
        batch.set(doc(db, 'agraciados', g.id), {
          id: g.id,
          eventId: EVENT_ID,
          name: g.name,
          indicanteName: g.indicanteName,
          indicanteRole: g.indicanteRole,
          indicantePartyState: g.indicantePartyState,
          isInMemoriam: Boolean(g.isInMemoriam),
          isInstitution: Boolean(g.isInstitution),
          checkedIn: false,
          checkedInAt: null,
          posto: null,
          representativeName: '',
          notes: '',
          isExtra: false,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        });
      }

      for (const i of initial.indicantes) {
        batch.set(doc(db, 'indicantes', i.id), {
          id: i.id,
          eventId: EVENT_ID,
          name: i.name,
          role: i.role,
          partyState: i.partyState,
          category: i.category,
          agraciadoNames: i.agraciadoNames,
          checkedIn: false,
          checkedInAt: null,
          posto: null,
          representativeName: '',
          notes: '',
          isExtra: false,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        });
      }

      batch.set(doc(db, 'config', 'event'), {
        eventId: EVENT_ID,
        lastUpdated: nowIso,
        seeded: true,
        updatedBy: user.uid,
      });

      await batch.commit();
      showToast('Todos os check-ins foram zerados para toda a equipe.');
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'agraciados');
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F5] text-slate-600 text-sm">
        Verificando sessão de credenciamento...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F4F6F5] flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full overflow-hidden shadow-xs">
          <div className="bg-[#007A33] px-6 py-5 text-white">
            <div className="text-xs font-medium text-emerald-100">
              {EVENT_META.organ}
            </div>
            <h1 className="font-display text-xl font-bold tracking-tight mt-1">
              {EVENT_META.title}
            </h1>
            <p className="text-xs text-emerald-100/90 mt-1">
              {EVENT_META.date} · {EVENT_META.timeRange} · {EVENT_META.location}
            </p>
          </div>

          <div className="p-6 space-y-5">
            <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-50 aspect-[16/9]">
              <img
                src="/assets/aistudio/bni-624x351px-medalha-m_6a073a95.jpg"
                alt="Medalha Mérito Legislativo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>

            <div className="space-y-1.5">
              <h2 className="font-display text-base font-bold text-slate-900">
                Acesso da Equipe de Credenciamento
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Entre com sua conta Google para acompanhar e registrar check-ins em tempo real nos
                postos do evento.
              </p>
            </div>

            {authError && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3.5 py-2.5">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              disabled={authActionBusy}
              className="w-full py-3 px-4 bg-[#007A33] hover:bg-[#006128] text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              <LogIn className="w-4 h-4" />
              <span>{authActionBusy ? 'Conectando...' : 'Entrar com Google'}</span>
            </button>

            <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Supervisão: {EVENT_META.supervision}</span>
              <span className="inline-flex items-center gap-1">
                <Award className="w-3.5 h-3.5 text-[#007A33]" />
                <span>Edição 2026</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!user.emailVerified) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F5] p-6">
        <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 text-center space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900">
            E-mail não verificado
          </h2>
          <p className="text-sm text-slate-600">
            Sua conta precisa ter o endereço de e-mail verificado para acessar o credenciamento.
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="px-4 py-2 text-sm font-semibold bg-[#007A33] text-white rounded-lg cursor-pointer"
          >
            Sair e usar outra conta
          </button>
        </div>
      </div>
    );
  }

  if (dataLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F5] text-slate-600 text-sm">
        Sincronizando lista oficial em tempo real...
      </div>
    );
  }

  const agraciadosCheckedIn = state.agraciados.filter((g) => g.checkedIn).length;
  const indicantesCheckedIn = state.indicantes.filter((i) => i.checkedIn).length;

  const activeCheckedCount =
    activeRole === 'agraciado' ? agraciadosCheckedIn : indicantesCheckedIn;
  const activeTotalCount =
    activeRole === 'agraciado' ? state.agraciados.length : state.indicantes.length;

  const awaitingInitialSeed = !configSeeded && state.agraciados.length === 0 && !isFirebaseAdmin;

  return (
    <>
      <div className="no-print min-h-screen flex flex-col bg-[#F4F6F5]">
        <HeaderBar
          screen={screen}
          activeRole={activeRole}
          activePosto={activePosto}
          checkedInCount={activeCheckedCount}
          totalCount={activeTotalCount}
          userEmail={user.email}
          onSignOut={handleSignOut}
          onNavigate={setScreen}
        />

        {awaitingInitialSeed && (
          <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-4">
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Aguardando inicialização da lista oficial.</p>
                <p className="mt-0.5 text-amber-800">
                  Peça ao administrador principal para acessar o aplicativo uma primeira vez para
                  carregar os 40 agraciados e 29 indicantes no banco compartilhado.
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="flex-1">
          {screen === 'select' && (
            <SelectionScreen
              state={state}
              activePosto={activePosto}
              onSelectPosto={setActivePosto}
              onSelectRole={handleSelectRole}
              onNavigate={setScreen}
              onOpenPrint={() => setIsPrintOpen(true)}
              onOpenWhatsApp={() => setIsWhatsAppOpen(true)}
            />
          )}

          {screen === 'checkin' && (
            <CheckinWorkspace
              state={state}
              activeRole={activeRole}
              activePosto={activePosto}
              onChangePosto={setActivePosto}
              onCheckin={handleCheckin}
              onUndoCheckin={handleUndoCheckin}
              onUpdateGuest={handleUpdateGuest}
              onOpenPrint={() => setIsPrintOpen(true)}
              onOpenWhatsApp={() => setIsWhatsAppOpen(true)}
            />
          )}

          {screen === 'painel' && (
            <DashboardPanel
              state={state}
              onOpenPrint={() => setIsPrintOpen(true)}
              onOpenWhatsApp={() => setIsWhatsAppOpen(true)}
            />
          )}

          {screen === 'admin' && (
            <AdminView
              state={state}
              adminToken={adminToken}
              onAdminTokenChange={setAdminToken}
              isFirebaseAdmin={isFirebaseAdmin}
              userEmail={user.email}
              onUndoCheckin={handleUndoCheckin}
              onCheckin={(guestType, id) => handleCheckin(guestType, id)}
              onDeleteExtra={handleDeleteExtra}
              onResetAll={handleResetAll}
              onSeedOfficial={async () => {
                if (user) {
                  await seedOfficialDatabase(user.uid);
                  showToast('Lista oficial inicializada com 0 check-ins.');
                }
              }}
              onOpenPrint={() => setIsPrintOpen(true)}
              onOpenWhatsApp={() => setIsWhatsAppOpen(true)}
            />
          )}
        </div>

        <PrintModal
          isOpen={isPrintOpen}
          state={state}
          sortBy={printSortBy}
          onChangeSortBy={setPrintSortBy}
          onClose={() => setIsPrintOpen(false)}
          onOpenWhatsApp={() => setIsWhatsAppOpen(true)}
        />

        <WhatsAppModal
          isOpen={isWhatsAppOpen}
          state={state}
          onClose={() => setIsWhatsAppOpen(false)}
        />

        {toast && (
          <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-lg shadow-lg flex items-center gap-2 text-xs font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toast}</span>
          </div>
        )}
      </div>

      {/* Print-only A4 layout rendered cleanly when window.print() is triggered */}
      <div className="hidden print-only">
        <PrintSheet
          event={state.event}
          agraciados={state.agraciados}
          sortBy={printSortBy}
          generatedAt={new Date().toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
        />
      </div>
    </>
  );
}
