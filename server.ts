import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { buildInitialState, DEFAULT_POSTOS, EVENT_META } from './src/data/seedData.ts';
import type {
  AgraciadoRecord,
  CheckinLogEntry,
  CredenciamentoState,
  GuestType,
  IndicanteRecord,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'credenciamento.json');
const SPREADSHEET_FILE = path.join(DATA_DIR, 'planilha_credenciados_2026.csv');
const SPREADSHEET_REL_PATH = 'data/planilha_credenciados_2026.csv';
const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'admin_auth.json');

const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas
const adminSessions = new Map<string, number>();

interface StoredAdminAuth {
  salt: string;
  hash: string;
  createdAt: string;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

function isAdminConfigured(): boolean {
  return Boolean(getEnvAdminPassword()) || fs.existsSync(ADMIN_AUTH_FILE);
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function constantTimeMatchHex(hexA: string, hexB: string): boolean {
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyAdminPassword(candidate: string): boolean {
  const envPass = getEnvAdminPassword();
  if (envPass) {
    const hashA = crypto.createHash('sha256').update(candidate).digest();
    const hashB = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(hashA, hashB);
  }

  if (!fs.existsSync(ADMIN_AUTH_FILE)) {
    return false;
  }

  try {
    const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf-8');
    const stored = JSON.parse(raw) as StoredAdminAuth;
    if (!stored?.salt || !stored?.hash) return false;
    const derived = hashPassword(candidate, stored.salt);
    return constantTimeMatchHex(derived, stored.hash);
  } catch {
    return false;
  }
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [token, expiresAt] of adminSessions.entries()) {
    if (expiresAt <= now) {
      adminSessions.delete(token);
    }
  }
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

function isTokenAuthenticated(token: string | null): boolean {
  if (!token) return false;
  pruneExpiredSessions();
  const expiresAt = adminSessions.get(token);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function issueAdminSessionToken(): string {
  pruneExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
  return token;
}

function escapeCsvCell(value: string): string {
  const cleaned = (value ?? '').replace(/\r?\n/g, ' ').trim();
  if (cleaned.includes(';') || cleaned.includes('"') || cleaned.includes(',')) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

function formatBrDateTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function generateCsvContent(
  state: CredenciamentoState,
  scope: 'presentes' | 'todos' = 'presentes',
  typeFilter: 'agraciados' | 'indicantes' | 'todos' = 'todos'
): string {
  const headers = [
    'Público',
    'Nome Completo',
    'Indicante / Cargo',
    'Partido / UF ou Agraciados Indicados',
    'Status Check-in',
    'Data e Horário Check-in',
    'Posto',
    'Representante / Acompanhante',
    'Inclusão no Local (Extra)',
    'Observações',
  ];

  const rows: string[][] = [];

  if (typeFilter === 'todos' || typeFilter === 'agraciados') {
    const list =
      scope === 'presentes'
        ? state.agraciados.filter((g) => g.checkedIn)
        : state.agraciados;

    for (const g of list) {
      rows.push([
        'Agraciado',
        g.name,
        `${g.indicanteName}${g.indicanteRole ? ` (${g.indicanteRole})` : ''}`,
        g.indicantePartyState,
        g.checkedIn ? 'Credenciado' : 'Pendente',
        formatBrDateTime(g.checkedInAt),
        g.posto ?? '',
        g.representativeName,
        g.isExtra ? 'Sim' : 'Não',
        g.notes,
      ]);
    }
  }

  if (typeFilter === 'todos' || typeFilter === 'indicantes') {
    const list =
      scope === 'presentes'
        ? state.indicantes.filter((i) => i.checkedIn)
        : state.indicantes;

    for (const i of list) {
      rows.push([
        'Indicante',
        i.name,
        i.role,
        `${i.partyState}${i.agraciadoNames.length ? ` · Indica: ${i.agraciadoNames.join(', ')}` : ''}`,
        i.checkedIn ? 'Credenciado' : 'Pendente',
        formatBrDateTime(i.checkedInAt),
        i.posto ?? '',
        i.representativeName,
        i.isExtra ? 'Sim' : 'Não',
        i.notes,
      ]);
    }
  }

  const lines = [
    headers.map(escapeCsvCell).join(';'),
    ...rows.map((r) => r.map(escapeCsvCell).join(';')),
  ];

  return '\uFEFF' + lines.join('\r\n');
}

function loadState(): CredenciamentoState {
  ensureDataDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as CredenciamentoState;
      if (parsed && Array.isArray(parsed.agraciados) && Array.isArray(parsed.indicantes)) {
        parsed.spreadsheetPath = SPREADSHEET_REL_PATH;
        parsed.postos = DEFAULT_POSTOS;
        parsed.event = EVENT_META;
        for (const g of parsed.agraciados) {
          if (g.posto === 'Plenário Ulisses Guimarães') g.posto = 'Plenário Ulysses Guimarães';
        }
        for (const i of parsed.indicantes) {
          if (i.posto === 'Plenário Ulisses Guimarães') i.posto = 'Plenário Ulysses Guimarães';
        }
        if (Array.isArray(parsed.logs)) {
          for (const l of parsed.logs) {
            if (l.posto === 'Plenário Ulisses Guimarães') l.posto = 'Plenário Ulysses Guimarães';
          }
        }
        return parsed;
      }
    } catch (err) {
      console.error('Erro ao ler estado salvo, reinicializando:', err);
    }
  }
  return buildInitialState(SPREADSHEET_REL_PATH);
}

function saveState(state: CredenciamentoState): void {
  ensureDataDir();
  state.lastUpdated = new Date().toISOString();
  state.spreadsheetPath = SPREADSHEET_REL_PATH;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  const csv = generateCsvContent(state, 'presentes', 'todos');
  fs.writeFileSync(SPREADSHEET_FILE, csv, 'utf-8');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  let state = loadState();

  // Admin password authentication endpoints
  app.get('/api/admin/status', (req, res) => {
    const token = extractBearerToken(req);
    res.json({
      configured: isAdminConfigured(),
      authenticated: isTokenAuthenticated(token),
      usesEnv: Boolean(getEnvAdminPassword()),
    });
  });

  app.post('/api/admin/claim', (req, res) => {
    if (isAdminConfigured()) {
      res.status(409).json({
        error: 'A senha do administrador já está definida. Faça login com a senha configurada.',
      });
      return;
    }

    const { password } = req.body as { password?: unknown };
    if (typeof password !== 'string' || password.trim().length < 6) {
      res.status(400).json({
        error: 'Defina uma senha com pelo menos 6 caracteres.',
      });
      return;
    }

    if (password.length > 128) {
      res.status(400).json({ error: 'A senha deve ter no máximo 128 caracteres.' });
      return;
    }

    ensureDataDir();
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPassword(password, salt);
    const payload: StoredAdminAuth = {
      salt,
      hash,
      createdAt: new Date().toISOString(),
    };

    try {
      fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(payload, null, 2), {
        encoding: 'utf-8',
        flag: 'wx',
      });
    } catch {
      res.status(409).json({
        error: 'A senha do administrador já foi configurada por outro acesso.',
      });
      return;
    }

    const token = issueAdminSessionToken();
    res.json({ token, configured: true, authenticated: true });
  });

  app.post('/api/admin/login', (req, res) => {
    if (!isAdminConfigured()) {
      res.status(400).json({ error: 'Senha do administrador ainda não configurada.' });
      return;
    }

    const { password } = req.body as { password?: unknown };
    if (typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Informe a senha do administrador.' });
      return;
    }

    if (!verifyAdminPassword(password)) {
      res.status(401).json({ error: 'Senha incorreta. Tente novamente.' });
      return;
    }

    const token = issueAdminSessionToken();
    res.json({ token, configured: true, authenticated: true });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      adminSessions.delete(token);
    }
    res.json({ ok: true });
  });

  // Legacy local state endpoints (kept compatible)
  app.get('/api/state', (_req, res) => {
    res.json(state);
  });

  app.post('/api/checkin', (req, res) => {
    const { guestType, id, posto, representativeName, notes } = req.body as {
      guestType?: GuestType;
      id?: string;
      posto?: string;
      representativeName?: string;
      notes?: string;
    };

    if (!guestType || !id || !posto) {
      res.status(400).json({ error: 'Campos obrigatórios ausentes (guestType, id, posto).' });
      return;
    }

    const now = new Date().toISOString();

    if (guestType === 'agraciado') {
      const guest = state.agraciados.find((g) => g.id === id);
      if (!guest) {
        res.status(404).json({ error: 'Agraciado não encontrado.' });
        return;
      }
      guest.checkedIn = true;
      guest.checkedInAt = now;
      guest.posto = posto;
      if (typeof representativeName === 'string') {
        guest.representativeName = representativeName.trim();
      }
      if (typeof notes === 'string') {
        guest.notes = notes.trim();
      }

      const logEntry: CheckinLogEntry = {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        guestId: guest.id,
        guestType: 'agraciado',
        name: guest.name,
        subtitle: `${guest.indicanteName}${guest.indicantePartyState ? ` (${guest.indicantePartyState})` : ''}`,
        posto,
        checkedInAt: now,
        isExtra: guest.isExtra,
        representativeName: guest.representativeName,
      };
      state.logs = [logEntry, ...state.logs.filter((l) => !(l.guestType === 'agraciado' && l.guestId === guest.id))];
    } else if (guestType === 'indicante') {
      const guest = state.indicantes.find((i) => i.id === id);
      if (!guest) {
        res.status(404).json({ error: 'Indicante não encontrado.' });
        return;
      }
      guest.checkedIn = true;
      guest.checkedInAt = now;
      guest.posto = posto;
      if (typeof representativeName === 'string') {
        guest.representativeName = representativeName.trim();
      }
      if (typeof notes === 'string') {
        guest.notes = notes.trim();
      }

      const logEntry: CheckinLogEntry = {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        guestId: guest.id,
        guestType: 'indicante',
        name: guest.name,
        subtitle: `${guest.role}${guest.partyState ? ` · ${guest.partyState}` : ''}`,
        posto,
        checkedInAt: now,
        isExtra: guest.isExtra,
        representativeName: guest.representativeName,
      };
      state.logs = [logEntry, ...state.logs.filter((l) => !(l.guestType === 'indicante' && l.guestId === guest.id))];
    } else {
      res.status(400).json({ error: 'Tipo de convidado inválido.' });
      return;
    }

    saveState(state);
    res.json(state);
  });

  app.post('/api/undo-checkin', (req, res) => {
    const { guestType, id } = req.body as { guestType?: GuestType; id?: string };
    if (!guestType || !id) {
      res.status(400).json({ error: 'Campos obrigatórios ausentes.' });
      return;
    }

    if (guestType === 'agraciado') {
      const guest = state.agraciados.find((g) => g.id === id);
      if (!guest) {
        res.status(404).json({ error: 'Agraciado não encontrado.' });
        return;
      }
      guest.checkedIn = false;
      guest.checkedInAt = null;
      guest.posto = null;
    } else if (guestType === 'indicante') {
      const guest = state.indicantes.find((i) => i.id === id);
      if (!guest) {
        res.status(404).json({ error: 'Indicante não encontrado.' });
        return;
      }
      guest.checkedIn = false;
      guest.checkedInAt = null;
      guest.posto = null;
    }

    state.logs = state.logs.filter((l) => !(l.guestType === guestType && l.guestId === id));
    saveState(state);
    res.json(state);
  });

  app.post('/api/update-guest', (req, res) => {
    const { guestType, id, representativeName, notes } = req.body as {
      guestType?: GuestType;
      id?: string;
      representativeName?: string;
      notes?: string;
    };

    if (!guestType || !id) {
      res.status(400).json({ error: 'Campos obrigatórios ausentes.' });
      return;
    }

    if (guestType === 'agraciado') {
      const guest = state.agraciados.find((g) => g.id === id);
      if (!guest) {
        res.status(404).json({ error: 'Agraciado não encontrado.' });
        return;
      }
      if (typeof representativeName === 'string') guest.representativeName = representativeName.trim();
      if (typeof notes === 'string') guest.notes = notes.trim();

      const logItem = state.logs.find((l) => l.guestType === 'agraciado' && l.guestId === id);
      if (logItem && typeof representativeName === 'string') {
        logItem.representativeName = guest.representativeName;
      }
    } else if (guestType === 'indicante') {
      const guest = state.indicantes.find((i) => i.id === id);
      if (!guest) {
        res.status(404).json({ error: 'Indicante não encontrado.' });
        return;
      }
      if (typeof representativeName === 'string') guest.representativeName = representativeName.trim();
      if (typeof notes === 'string') guest.notes = notes.trim();

      const logItem = state.logs.find((l) => l.guestType === 'indicante' && l.guestId === id);
      if (logItem && typeof representativeName === 'string') {
        logItem.representativeName = guest.representativeName;
      }
    }

    saveState(state);
    res.json(state);
  });

  app.post('/api/extra', (req, res) => {
    const {
      guestType,
      name,
      indicanteOrRole,
      partyState,
      posto,
      representativeName,
      notes,
      checkInNow = true,
    } = req.body as {
      guestType?: GuestType;
      name?: string;
      indicanteOrRole?: string;
      partyState?: string;
      posto?: string;
      representativeName?: string;
      notes?: string;
      checkInNow?: boolean;
    };

    if (!guestType || !name || !name.trim()) {
      res.status(400).json({ error: 'Informe o nome completo para a inclusão no local.' });
      return;
    }

    const now = new Date().toISOString();
    const effectivePosto = posto || 'Plenário Ulysses Guimarães';

    if (guestType === 'agraciado') {
      const newRecord: AgraciadoRecord = {
        id: `agr-extra-${Date.now()}`,
        name: name.trim(),
        indicanteName: (indicanteOrRole || 'Inclusão no Local').trim(),
        indicanteRole: 'Inclusão Extra no Evento',
        indicantePartyState: (partyState || '').trim(),
        checkedIn: Boolean(checkInNow),
        checkedInAt: checkInNow ? now : null,
        posto: checkInNow ? effectivePosto : null,
        representativeName: (representativeName || '').trim(),
        notes: (notes || '').trim(),
        isExtra: true,
      };
      state.agraciados.push(newRecord);

      if (checkInNow) {
        state.logs = [
          {
            id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            guestId: newRecord.id,
            guestType: 'agraciado',
            name: newRecord.name,
            subtitle: newRecord.indicanteName,
            posto: effectivePosto,
            checkedInAt: now,
            isExtra: true,
            representativeName: newRecord.representativeName,
          },
          ...state.logs,
        ];
      }
    } else {
      const newRecord: IndicanteRecord = {
        id: `ind-extra-${Date.now()}`,
        name: name.trim(),
        role: (indicanteOrRole || 'Autoridade / Convidado Extra').trim(),
        partyState: (partyState || '').trim(),
        category: 'Liderança',
        agraciadoNames: [],
        checkedIn: Boolean(checkInNow),
        checkedInAt: checkInNow ? now : null,
        posto: checkInNow ? effectivePosto : null,
        representativeName: (representativeName || '').trim(),
        notes: (notes || '').trim(),
        isExtra: true,
      };
      state.indicantes.push(newRecord);

      if (checkInNow) {
        state.logs = [
          {
            id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            guestId: newRecord.id,
            guestType: 'indicante',
            name: newRecord.name,
            subtitle: `${newRecord.role}${newRecord.partyState ? ` · ${newRecord.partyState}` : ''}`,
            posto: effectivePosto,
            checkedInAt: now,
            isExtra: true,
            representativeName: newRecord.representativeName,
          },
          ...state.logs,
        ];
      }
    }

    saveState(state);
    res.json(state);
  });

  app.post('/api/delete-extra', (req, res) => {
    const { guestType, id } = req.body as { guestType?: GuestType; id?: string };
    if (!guestType || !id) {
      res.status(400).json({ error: 'Campos obrigatórios ausentes.' });
      return;
    }

    if (guestType === 'agraciado') {
      state.agraciados = state.agraciados.filter((g) => !(g.id === id && g.isExtra));
    } else {
      state.indicantes = state.indicantes.filter((i) => !(i.id === id && i.isExtra));
    }

    state.logs = state.logs.filter((l) => !(l.guestType === guestType && l.guestId === id));
    saveState(state);
    res.json(state);
  });

  app.post('/api/reset', (req, res) => {
    const token = extractBearerToken(req);
    if (!isTokenAuthenticated(token)) {
      res.status(401).json({ error: 'Autenticação de administrador necessária.' });
      return;
    }
    state = buildInitialState(SPREADSHEET_REL_PATH);
    saveState(state);
    res.json(state);
  });

  app.get('/api/export/csv', (req, res) => {
    const scope = req.query.scope === 'todos' ? 'todos' : 'presentes';
    const typeParam = req.query.type;
    const typeFilter =
      typeParam === 'agraciados' || typeParam === 'indicantes' ? typeParam : 'todos';

    const csv = generateCsvContent(state, scope, typeFilter);
    const filename =
      scope === 'presentes'
        ? `planilha_presentes_medalha_2026_${typeFilter}.csv`
        : `planilha_completa_medalha_2026_${typeFilter}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor de credenciamento ativo em http://localhost:${PORT}`);
  });
}

startServer();
