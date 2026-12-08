const express = require('express');
const router  = express.Router();
const { dbGet, dbAll, dbRun, getLegacyDate, emEsperaSQL } = require('../db-helpers');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getAllowedAtendimentoIds } = require('../access-control');
const { runExclusive } = require('../tx-lock');

// FontAwesome class strings only contain letters, digits, spaces, hyphens, underscores.
// Reject anything else so an admin-supplied icone can't inject markup into class="...".
function sanitizeIcone(v) {
  const s = String(v == null ? '' : v).trim();
  return (s && /^[\w\s-]+$/.test(s)) ? s : 'fa-solid fa-ticket';
}

let _io;

const pausedGuiches = new Map(); // guiche -> { motivo, desde }

async function broadcastStats() {
  try {
    const today = getLegacyDate();
    const stats = await dbGet(`
      SELECT
        COUNT(CASE WHEN data_chamada IS NOT NULL THEN 1 END) as chamados_hoje,
        COUNT(CASE WHEN codigo_operacao = 2 THEN 1 END) as atendidos_hoje,
        CAST(AVG(CASE WHEN tempo_chamada IS NOT NULL AND tempo_chamada > 0 THEN tempo_chamada END) AS INTEGER) as tempo_medio_espera_s
      FROM operacao
      WHERE data_impressao = ?
    `, [today]);
    const em_espera = await dbGet(
      `SELECT COUNT(*) as n FROM fila_senha WHERE ${emEsperaSQL()}`
    );
    _io.emit('stats-atualizadas', {
      chamados_hoje:        stats.chamados_hoje        || 0,
      atendidos_hoje:       stats.atendidos_hoje       || 0,
      tempo_medio_espera_s: stats.tempo_medio_espera_s || 0,
      em_espera:            em_espera.n                || 0
    });
  } catch (e) { /* non-fatal */ }
}

async function broadcastGuichesAtivos() {
  try {
    const ativos = await dbAll(`
      SELECT fs.senha as identificador, fs.chamado_guiche as guiche,
             fs.chamado_operador as operador,
             REPLACE(REPLACE(a.nome_principal,' GERAL',''),' PREFERENCIAL','') as servico_nome
      FROM fila_senha fs
      JOIN atendimento a ON fs.codigo_atendimento = a.codigo
      WHERE fs.chamado = 1 AND fs.disponivel = 1 AND fs.excluido = 0
        AND fs.codigo IN (
          SELECT MAX(codigo) FROM fila_senha
          WHERE chamado = 1 AND disponivel = 1 AND excluido = 0
          GROUP BY chamado_guiche
        )
      ORDER BY fs.chamado_guiche
    `);
    _io.emit('guiches-ativos', ativos);
  } catch (e) { /* non-fatal */ }
}

// ── Guichê pause/resume ──────────────────────────────────────────────────
router.get('/guiche/status', (req, res) => {
  res.json([...pausedGuiches.entries()].map(([guiche, info]) => ({ guiche, ...info })));
});

router.post('/guiche/pausar', requireAuth, (req, res) => {
  const { guiche, motivo } = req.body;
  if (!guiche) return res.status(400).json({ error: 'guiche obrigatório' });
  pausedGuiches.set(String(guiche), { motivo: motivo || 'Pausa', desde: new Date().toISOString() });
  _io.emit('guiche-status', [...pausedGuiches.entries()].map(([g, info]) => ({ guiche: g, ...info })));
  res.json({ success: true });
});

router.post('/guiche/retomar', requireAuth, (req, res) => {
  const { guiche } = req.body;
  if (!guiche) return res.status(400).json({ error: 'guiche obrigatório' });
  pausedGuiches.delete(String(guiche));
  _io.emit('guiche-status', [...pausedGuiches.entries()].map(([g, info]) => ({ guiche: g, ...info })));
  res.json({ success: true });
});

// 2. ATENDIMENTOS (SERVICES) ROUTES
router.get('/atendimentos', async (req, res) => {
  const { usuarioId } = req.query;
  try {
    let atendimentos = await dbAll("SELECT codigo as id, nome_principal as nome, prefixo as sigla, CAST(contador_inicial as INTEGER) as numero_inicial, CAST(contador_maximo as INTEGER) as numero_maximo, designacao_cor as cor, COALESCE(icone, 'fa-solid fa-ticket') as icone FROM atendimento");

    const allowed = await getAllowedAtendimentoIds(usuarioId);
    if (allowed !== null) {
      atendimentos = atendimentos.filter(a => allowed.includes(a.id));
    }

    res.json(atendimentos);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/atendimentos', requireAdmin, async (req, res) => {
  const { id, nome, sigla, numero_inicial, numero_maximo, cor, icone } = req.body;
  const iconeVal = sanitizeIcone(icone);
  try {
    if (id) {
      await dbRun(
        "UPDATE atendimento SET nome_principal = ?, nome_secundario = ?, prefixo = ?, contador_inicial = ?, contador_maximo = ?, designacao_cor = ?, icone = ? WHERE codigo = ?",
        [nome.toUpperCase(), nome.toUpperCase(), sigla.toUpperCase(), String(numero_inicial), String(numero_maximo), cor.toUpperCase(), iconeVal, id]
      );
    } else {
      await dbRun(
        "INSERT INTO atendimento (nome_principal, nome_secundario, prefixo, contador_inicial, contador_maximo, designacao_cor, icone) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [nome.toUpperCase(), nome.toUpperCase(), sigla.toUpperCase(), String(numero_inicial || 1), String(numero_maximo || 9999), cor.toUpperCase(), iconeVal]
      );
    }
    const list = await dbAll("SELECT codigo as id, nome_principal as nome, prefixo as sigla, CAST(contador_inicial as INTEGER) as numero_inicial, CAST(contador_maximo as INTEGER) as numero_maximo, designacao_cor as cor, COALESCE(icone, 'fa-solid fa-ticket') as icone FROM atendimento");
    _io.emit('atendimentos-atualizados', list);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/atendimentos/:id', requireAdmin, async (req, res) => {
  try {
    await dbRun("DELETE FROM atendimento WHERE codigo = ?", [req.params.id]);
    const list = await dbAll("SELECT codigo as id, nome_principal as nome, prefixo as sigla, CAST(contador_inicial as INTEGER) as numero_inicial, CAST(contador_maximo as INTEGER) as numero_maximo, designacao_cor as cor, COALESCE(icone, 'fa-solid fa-ticket') as icone FROM atendimento");
    _io.emit('atendimentos-atualizados', list);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. SERVICOS — high-level CRUD (auto-manages GERAL + PREFERENCIAL pair)
router.get('/servicos', requireAuth, async (req, res) => {
  try {
    const all = await dbAll(
      "SELECT codigo as id, nome_principal as nome, prefixo as sigla, CAST(contador_inicial as INTEGER) as num_ini, CAST(contador_maximo as INTEGER) as num_max, COALESCE(icone, 'fa-solid fa-ticket') as icone, COALESCE(som, 'chime') as som, audio_sequencia FROM atendimento ORDER BY nome_principal"
    );
    const groups = {};
    all.forEach(s => {
      const isPref = /PREFERENCIAL\s*$/i.test(s.nome);
      const base = s.nome.replace(/\s+GERAL\s*$/i,'').replace(/\s+PREFERENCIAL\s*$/i,'').trim();
      if (!groups[base]) groups[base] = { nome: base };
      const g = groups[base];
      if (isPref) {
        g.id_pref = s.id;
        g.sigla_pref = s.sigla;
      } else {
        g.id = s.id;
        g.sigla_geral = s.sigla;
      }
      // A linha GERAL manda nos campos compartilhados, mas se ela nao existe a
      // PREFERENCIAL preenche — senao o grupo orfao volta com tudo undefined.
      if (!isPref || g.icone === undefined) {
        g.icone = s.icone;
        g.num_ini = s.num_ini;
        g.num_max = s.num_max;
        g.som = s.som;
        g.audio_sequencia = s.audio_sequencia;
      }
    });
    res.json(Object.values(groups));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/servicos', requireAdmin, async (req, res) => {
  const { id, id_pref, nome, sigla_geral, sigla_pref, num_ini, num_max, icone, som } = req.body;
  const VALID_SOUNDS = ['chime', 'bell', 'duplo', 'fanfarra', 'silencioso'];
  const ic  = sanitizeIcone(icone);
  const sm  = VALID_SOUNDS.includes(som) ? som : null; // null = manter o atual (COALESCE no UPDATE)
  const nom = (nome || '').trim().toUpperCase();
  const sg  = (sigla_geral || '').trim().toUpperCase();
  const sp  = (sigla_pref  || '').trim().toUpperCase();
  const niN = parseInt(num_ini, 10) || 1;
  const nmN = parseInt(num_max, 10) || 9999;
  const ni  = String(niN);
  const nm  = String(nmN);
  // audio_sequencia: array de strings → string JSON; vazio/inválido → null
  let audioSeq = null;
  if (Array.isArray(req.body.audio_sequencia) && req.body.audio_sequencia.length > 0) {
    audioSeq = JSON.stringify(req.body.audio_sequencia.map(t => String(t)));
  }
  if (!nom || !sg || !sp) return res.status(400).json({ error: 'Nome e ambas as siglas são obrigatórios' });
  if (sg === sp) return res.status(400).json({ error: 'As siglas GERAL e PREFERENCIAL devem ser diferentes' });
  if (niN < 1 || nmN < niN) return res.status(400).json({ error: 'Numeração inválida: inicial deve ser >= 1 e <= máxima' });
  try {
    // senha = prefixo + contador, e o contador é por codigo_atendimento: duas linhas com o
    // mesmo prefixo emitem senhas idênticas no mesmo dia.
    const ownIds = [id, id_pref].filter(Boolean).map(Number);
    const skip = ownIds.length ? ` AND codigo NOT IN (${ownIds.map(() => '?').join(',')})` : '';
    const clash = await dbGet(
      `SELECT prefixo FROM atendimento WHERE UPPER(prefixo) IN (UPPER(?), UPPER(?))${skip} LIMIT 1`,
      [sg, sp, ...ownIds]
    );
    if (clash) return res.status(400).json({ error: `Sigla "${clash.prefixo}" já está em uso por outro serviço` });
    if (!id && !id_pref) {
      const nomeUsado = await dbGet(
        "SELECT codigo FROM atendimento WHERE UPPER(nome_principal) IN (UPPER(?), UPPER(?), UPPER(?)) LIMIT 1",
        [nom, nom+' GERAL', nom+' PREFERENCIAL']
      );
      if (nomeUsado) return res.status(400).json({ error: `Já existe um serviço chamado "${nom}"` });
    }
    // Par GERAL+PREFERENCIAL: as duas linhas ou nenhuma. runExclusive impede que este
    // BEGIN colida com o de gerar/chamar-proxima na conexão compartilhada.
    await runExclusive(async () => {
      await dbRun('BEGIN IMMEDIATE');
      try {
    if (id) {
      await dbRun(
        "UPDATE atendimento SET nome_principal=?,nome_secundario=?,prefixo=?,contador_inicial=?,contador_maximo=?,icone=?,som=COALESCE(?, som),audio_sequencia=? WHERE codigo=?",
        [nom+' GERAL', nom+' GERAL', sg, ni, nm, ic, sm, audioSeq, id]
      );
      if (id_pref) {
        await dbRun(
          "UPDATE atendimento SET nome_principal=?,nome_secundario=?,prefixo=?,contador_inicial=?,contador_maximo=?,icone=?,som=COALESCE(?, som),audio_sequencia=? WHERE codigo=?",
          [nom+' PREFERENCIAL', nom+' PREFERENCIAL', sp, ni, nm, ic, sm, audioSeq, id_pref]
        );
      } else {
        await dbRun(
          "INSERT INTO atendimento (nome_principal,nome_secundario,prefixo,contador_inicial,contador_maximo,designacao_cor,icone,som,audio_sequencia) VALUES (?,?,?,?,?,'AMARELO',?,?,?)",
          [nom+' PREFERENCIAL', nom+' PREFERENCIAL', sp, ni, nm, ic, sm || 'chime', audioSeq]
        );
      }
    } else {
      await dbRun(
        "INSERT INTO atendimento (nome_principal,nome_secundario,prefixo,contador_inicial,contador_maximo,designacao_cor,icone,som,audio_sequencia) VALUES (?,?,?,?,?,'AMARELO',?,?,?)",
        [nom+' GERAL', nom+' GERAL', sg, ni, nm, ic, sm || 'chime', audioSeq]
      );
      await dbRun(
        "INSERT INTO atendimento (nome_principal,nome_secundario,prefixo,contador_inicial,contador_maximo,designacao_cor,icone,som,audio_sequencia) VALUES (?,?,?,?,?,'AMARELO',?,?,?)",
        [nom+' PREFERENCIAL', nom+' PREFERENCIAL', sp, ni, nm, ic, sm || 'chime', audioSeq]
      );
    }
        await dbRun('COMMIT');
      } catch (e) {
        await dbRun('ROLLBACK');
        throw e;
      }
    });
    const list = await dbAll("SELECT codigo as id, nome_principal as nome, prefixo as sigla, CAST(contador_inicial as INTEGER) as numero_inicial, CAST(contador_maximo as INTEGER) as numero_maximo, designacao_cor as cor, COALESCE(icone, 'fa-solid fa-ticket') as icone FROM atendimento");
    _io.emit('atendimentos-atualizados', list);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/servicos/:id', requireAdmin, async (req, res) => {
  try {
    const svc = await dbGet("SELECT nome_principal FROM atendimento WHERE codigo=?", [req.params.id]);
    if (!svc) return res.status(404).json({ error: 'Serviço não encontrado' });
    const base = svc.nome_principal.replace(/\s+GERAL\s*$/i,'').replace(/\s+PREFERENCIAL\s*$/i,'').trim();
    const alvos = await dbAll(
      "SELECT codigo FROM atendimento WHERE UPPER(nome_principal) IN (UPPER(?), UPPER(?), UPPER(?))",
      [base, base+' GERAL', base+' PREFERENCIAL']
    );
    const ids = alvos.map(a => a.codigo);
    if (ids.length === 0) return res.status(404).json({ error: 'Serviço não encontrado' });
    const phs = ids.map(() => '?').join(',');
    // PRAGMA foreign_keys está off (schema legado), então o ON DELETE CASCADE de
    // config_ad_ou_atendimento não dispara — limpamos na mão, na mesma transação.
    // As senhas pendentes viram excluídas em vez de apagadas: sem isso ficam
    // inalcançáveis para sempre e ainda contam no "em espera". O histórico em
    // operacao é preservado de propósito (trilha de auditoria).
    await runExclusive(async () => {
      await dbRun('BEGIN IMMEDIATE');
      try {
        await dbRun(
          `UPDATE fila_senha SET excluido = 1, disponivel = 0
           WHERE codigo_atendimento IN (${phs}) AND excluido = 0`, ids
        );
        await dbRun(`DELETE FROM config_ad_ou_atendimento WHERE codigo_atendimento IN (${phs})`, ids);
        await dbRun(`DELETE FROM atendimento WHERE codigo IN (${phs})`, ids);
        await dbRun('COMMIT');
      } catch (e) {
        await dbRun('ROLLBACK');
        throw e;
      }
    });
    const list = await dbAll("SELECT codigo as id, nome_principal as nome, prefixo as sigla, CAST(contador_inicial as INTEGER) as numero_inicial, CAST(contador_maximo as INTEGER) as numero_maximo, designacao_cor as cor, COALESCE(icone, 'fa-solid fa-ticket') as icone FROM atendimento");
    _io.emit('atendimentos-atualizados', list);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Totem: public list of service types (no auth — totem is a public kiosk)
router.get('/atendimentos/publicos', async (req, res) => {
  try {
    const rows = await dbAll(
      "SELECT codigo as id, nome_principal as nome, prefixo as sigla, designacao_cor as cor, COALESCE(icone, 'fa-solid fa-ticket') as icone FROM atendimento ORDER BY nome_principal"
    );
    const publicos = rows
      .filter(r => !/PREFERENCIAL/i.test(r.nome))
      .map(r => ({
        id: r.id,
        nome: r.nome.replace(/\s+GERAL\s*$/i, '').trim(),
        sigla: r.sigla,
        cor: r.cor,
        icone: r.icone
      }));
    res.json(publicos);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar serviços' });
  }
});

// Grouped services endpoint — merges GERAL/PREFERENCIAL pairs into one entry per sector
router.get('/atendimentos/agrupados', requireAuth, async (req, res) => {
  try {
    let all = await dbAll("SELECT codigo as id, nome_principal as nome, prefixo as sigla, designacao_cor as cor, COALESCE(icone, 'fa-solid fa-ticket') as icone FROM atendimento");

    const allowed = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowed !== null) {
      all = all.filter(a => allowed.includes(a.id));
    }

    // Group: strip " GERAL" / " PREFERENCIAL" suffix to get base name
    const groups = {};
    all.forEach(s => {
      const baseName = s.nome
        .replace(/\s+GERAL\s*$/i, '')
        .replace(/\s+PREFERENCIAL\s*$/i, '')
        .trim();
      const isPreferencial = /PREFERENCIAL\s*$/i.test(s.nome);

      if (!groups[baseName]) {
        groups[baseName] = {
          id: !isPreferencial ? s.id : s.id,
          nome: baseName,
          sigla: s.sigla.replace(/P$/, '').trim(),
          cor: s.cor,
          icone: s.icone,
          ids_geral: [],
          ids_preferencial: [],
          all_ids: []
        };
      }
      if (isPreferencial) {
        groups[baseName].ids_preferencial.push(s.id);
      } else {
        groups[baseName].ids_geral.push(s.id);
        groups[baseName].id = s.id; // canonical ID = GERAL variant
        groups[baseName].sigla = s.sigla;
        groups[baseName].icone = s.icone; // canonical icon = GERAL variant
      }
      groups[baseName].all_ids.push(s.id);
    });

    res.json(Object.values(groups));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/stats/hoje', async (req, res) => {
  try {
    const today = getLegacyDate();
    const stats = await dbGet(`
      SELECT
        COUNT(CASE WHEN data_chamada IS NOT NULL THEN 1 END) as chamados_hoje,
        COUNT(CASE WHEN codigo_operacao = 2 THEN 1 END) as atendidos_hoje,
        CAST(AVG(CASE WHEN tempo_chamada IS NOT NULL AND tempo_chamada > 0 THEN tempo_chamada END) AS INTEGER) as tempo_medio_espera_s
      FROM operacao
      WHERE data_impressao = ?
    `, [today]);
    const em_espera = await dbGet(
      `SELECT COUNT(*) as n FROM fila_senha WHERE ${emEsperaSQL()}`
    );
    res.json({
      chamados_hoje:        stats.chamados_hoje        || 0,
      atendidos_hoje:       stats.atendidos_hoje       || 0,
      tempo_medio_espera_s: stats.tempo_medio_espera_s || 0,
      em_espera:            em_espera.n                || 0
    });
  } catch (error) {
    res.json({ chamados_hoje: 0, atendidos_hoje: 0, tempo_medio_espera_s: 0, em_espera: 0 });
  }
});

module.exports = (io) => {
  _io = io;
  return router;
};
module.exports.broadcastStats         = () => broadcastStats();
module.exports.broadcastGuichesAtivos = () => broadcastGuichesAtivos();
module.exports.pausedGuiches          = pausedGuiches;
module.exports.isGuichePaused = (guiche) => pausedGuiches.has(String(guiche));
