const express = require('express');
const router  = express.Router();
const { dbGet, dbAll, getLegacyDate } = require('../db-helpers');
const { getAllowedAtendimentoIds } = require('../access-control');
const { requireAuth } = require('../middleware/auth');

// 6.5. REPORTS ENGINE
router.get('/relatorios/geral', requireAuth, async (req, res) => {
  const { data_inicial, data_final, codigo_atendimento } = req.query;
  try {
    let whereClauses = [];
    let params = [];

    if (data_inicial && data_final) {
      whereClauses.push("data_impressao BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      whereClauses.push("data_impressao BETWEEN ? AND ?");
      params.push(today, today);
    }

    // Accept comma-separated IDs (group of GERAL+PREFERENCIAL)
    if (codigo_atendimento) {
      const ids = String(codigo_atendimento).split(',').map(v => parseInt(v.trim(), 10)).filter(Boolean);
      if (ids.length === 1) {
        whereClauses.push("codigo_atendimento = ?");
        params.push(ids[0]);
      } else if (ids.length > 1) {
        const phs = ids.map(() => '?').join(',');
        whereClauses.push(`codigo_atendimento IN (${phs})`);
        params.push(...ids);
      }
    }

    const allowedIds = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) {
        whereClauses.push("1 = 0");
      } else {
        const idPlaceholders = allowedIds.map(() => '?').join(',');
        whereClauses.push(`codigo_atendimento IN (${idPlaceholders})`);
        params.push(...allowedIds);
      }
    }

    const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const totalQuery = `SELECT COUNT(*) as count FROM operacao ${whereStr}`;
    const totalResult = await dbGet(totalQuery, params);

    const concluidasWhere = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")} AND codigo_operacao = 2` : "WHERE codigo_operacao = 2";
    const concluidasQuery = `SELECT COUNT(*) as count FROM operacao ${concluidasWhere}`;
    const concluidasResult = await dbGet(concluidasQuery, params);

    const waitWhere = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")} AND data_chamada IS NOT NULL` : "WHERE data_chamada IS NOT NULL";
    const waitQuery = `
      SELECT
        AVG(tempo_chamada) as avg_espera,
        AVG(tempo_atendimento) as avg_atendimento
      FROM operacao
      ${waitWhere}
    `;
    const timesResult = await dbGet(waitQuery, params);

    res.json({
      status: [
        { status: 'espera', total: Math.max(0, totalResult.count - concluidasResult.count) },
        { status: 'concluido', total: concluidasResult.count }
      ],
      avg_espera_segundos: Math.round(timesResult.avg_espera || 0),
      avg_atendimento_segundos: Math.round(timesResult.avg_atendimento || 0)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/relatorios/por-servico', requireAuth, async (req, res) => {
  const { data_inicial, data_final } = req.query;
  try {
    let whereClauses = [];
    let params = [];

    if (data_inicial && data_final) {
      whereClauses.push("o.data_impressao BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      whereClauses.push("o.data_impressao BETWEEN ? AND ?");
      params.push(today, today);
    }

    const allowedIds = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) {
        whereClauses.push("1 = 0");
      } else {
        const idPlaceholders = allowedIds.map(() => '?').join(',');
        whereClauses.push(`a.codigo IN (${idPlaceholders})`);
        params.push(...allowedIds);
      }
    }

    const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const query = `
      SELECT
        TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', '')) as servico_nome,
        COUNT(o.codigo) as total,
        AVG(o.tempo_chamada) as avg_espera
      FROM operacao o
      JOIN atendimento a ON o.codigo_atendimento = a.codigo
      ${whereStr}
      GROUP BY TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', ''))
      ORDER BY total DESC
      LIMIT 10
    `;
    const list = await dbAll(query, params);
    res.json(list);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/relatorios/por-operador', requireAuth, async (req, res) => {
  const { data_inicial, data_final } = req.query;
  try {
    let whereClauses = ["o.codigo_operacao = 2", "o.tempo_atendimento IS NOT NULL"];
    let params = [];

    if (data_inicial && data_final) {
      whereClauses.push("o.data_impressao BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      whereClauses.push("o.data_impressao BETWEEN ? AND ?");
      params.push(today, today);
    }

    const allowedIds = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) {
        whereClauses.push("1 = 0");
      } else {
        const idPlaceholders = allowedIds.map(() => '?').join(',');
        whereClauses.push(`o.codigo_atendimento IN (${idPlaceholders})`);
        params.push(...allowedIds);
      }
    }

    const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const query = `
      SELECT u.nome as operador_nome, COUNT(o.codigo) as total_atendidos,
             AVG(o.tempo_atendimento) as avg_atendimento
      FROM operador u
      JOIN operacao o ON o.codigo_operador_chamada = u.codigo
      ${whereStr}
      GROUP BY u.codigo
      ORDER BY total_atendidos DESC
      LIMIT 10
    `;
    const list = await dbAll(query, params);
    res.json(list);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/relatorios/detalhado', requireAuth, async (req, res) => {
  const { data_inicial, data_final, codigo_atendimento } = req.query;
  try {
    let whereClauses = [];
    let params = [];

    if (data_inicial && data_final) {
      whereClauses.push("o.data_impressao BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      whereClauses.push("o.data_impressao BETWEEN ? AND ?");
      params.push(today, today);
    }

    // Accept comma-separated IDs (group of GERAL+PREFERENCIAL)
    if (codigo_atendimento) {
      const ids = String(codigo_atendimento).split(',').map(v => parseInt(v.trim(), 10)).filter(Boolean);
      if (ids.length === 1) {
        whereClauses.push("o.codigo_atendimento = ?");
        params.push(ids[0]);
      } else if (ids.length > 1) {
        const phs = ids.map(() => '?').join(',');
        whereClauses.push(`o.codigo_atendimento IN (${phs})`);
        params.push(...ids);
      }
    }

    const allowedIds = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) {
        whereClauses.push("1 = 0");
      } else {
        const idPlaceholders = allowedIds.map(() => '?').join(',');
        whereClauses.push(`o.codigo_atendimento IN (${idPlaceholders})`);
        params.push(...allowedIds);
      }
    }

    const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const query = `
      SELECT o.codigo, o.senha as identificador,
             REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', '') as servico_nome,
             u.nome as operador_nome, o.guiche, o.data_impressao, o.hora_impressao,
             o.data_chamada, o.hora_chamada, o.tempo_chamada, o.tempo_atendimento,
             o.codigo_operacao
      FROM operacao o
      JOIN atendimento a ON o.codigo_atendimento = a.codigo
      LEFT JOIN operador u ON o.codigo_operador_chamada = u.codigo
      ${whereStr}
      ORDER BY o.data_impressao DESC, o.hora_impressao DESC, o.codigo DESC
      LIMIT 1000
    `;
    const list = await dbAll(query, params);
    res.json(list);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/relatorios/satisfacao', requireAuth, async (req, res) => {
  const { data_inicial, data_final, codigo_atendimento, operador } = req.query;
  try {
    let where = [];
    let params = [];

    if (data_inicial && data_final) {
      where.push("date(ps.data_hora, 'localtime') BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      where.push("date(ps.data_hora, 'localtime') BETWEEN ? AND ?");
      params.push(today, today);
    }
    if (operador) { where.push("ps.operador = ?"); params.push(operador); }
    // Accept comma-separated IDs (group of GERAL+PREFERENCIAL), like /relatorios/geral.
    if (codigo_atendimento) {
      const ids = String(codigo_atendimento).split(',').map(v => parseInt(v.trim(), 10)).filter(Boolean);
      if (ids.length === 1) {
        where.push("o.codigo_atendimento = ?");
        params.push(ids[0]);
      } else if (ids.length > 1) {
        const phs = ids.map(() => '?').join(',');
        where.push(`o.codigo_atendimento IN (${phs})`);
        params.push(...ids);
      }
    }

    // Enforce OU boundaries for non-admin operators (consistent with sibling reports).
    const allowedIds = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) {
        where.push("1 = 0");
      } else {
        const ph = allowedIds.map(() => '?').join(',');
        where.push(`o.codigo_atendimento IN (${ph})`);
        params.push(...allowedIds);
      }
    }

    const whereStr = `WHERE ${where.join(" AND ")}`;
    const base = `
      FROM pesquisa_satisfacao ps
      LEFT JOIN operacao o ON ps.codigo_operacao = o.codigo
      LEFT JOIN atendimento a ON o.codigo_atendimento = a.codigo
      ${whereStr}`;

    const resumo = await dbGet(
      `SELECT COUNT(*) as total, ROUND(AVG(ps.nota), 1) as media,
              ROUND(100.0 * SUM(CASE WHEN ps.nota >= 4 THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 0) as pct_satisfeito
       ${base}`, params);

    const distRows = await dbAll(`SELECT ps.nota as nota, COUNT(*) as total ${base} GROUP BY ps.nota`, params);
    const total = resumo.total || 0;
    const distMap = {};
    distRows.forEach(r => { distMap[r.nota] = r.total; });
    const distribuicao = [1, 2, 3, 4, 5].map(n => ({
      nota: n,
      total: distMap[n] || 0,
      pct: total ? Math.round(100 * (distMap[n] || 0) / total) : 0
    }));

    const por_operador = await dbAll(
      `SELECT ps.operador as operador, COUNT(*) as total, ROUND(AVG(ps.nota), 1) as media
       ${base} GROUP BY ps.operador ORDER BY total DESC LIMIT 20`, params);

    const por_servico = await dbAll(
      `SELECT TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', '')) as servico,
              COUNT(*) as total, ROUND(AVG(ps.nota), 1) as media
       ${base} GROUP BY TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', ''))
       ORDER BY total DESC LIMIT 20`, params);

    const comentarios = await dbAll(
      `SELECT ps.nota as nota, ps.operador as operador, ps.guiche as guiche,
              TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', '')) as servico,
              ps.comentarios as comentarios, ps.data_hora as data_hora
       ${base} AND TRIM(COALESCE(ps.comentarios, '')) <> ''
       ORDER BY ps.data_hora DESC LIMIT 200`, params);

    res.json({
      resumo: { total, media: resumo.media || 0, pct_satisfeito: resumo.pct_satisfeito || 0 },
      distribuicao,
      por_operador,
      por_servico,
      comentarios
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/relatorios/horarios', requireAuth, async (req, res) => {
  const { data_inicial, data_final, codigo_atendimento } = req.query;
  try {
    // Count CALLED tickets in the date range (data_impressao is local 'YYYY-MM-DD';
    // hora_chamada is local 'HHMMSS' — both local, no UTC adjustment needed).
    let where = ["data_chamada IS NOT NULL"];
    let params = [];

    if (data_inicial && data_final) {
      where.push("data_impressao BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      where.push("data_impressao BETWEEN ? AND ?");
      params.push(today, today);
    }

    if (codigo_atendimento) {
      const ids = String(codigo_atendimento).split(',').map(v => parseInt(v.trim(), 10)).filter(Boolean);
      if (ids.length === 1) { where.push("codigo_atendimento = ?"); params.push(ids[0]); }
      else if (ids.length > 1) { const ph = ids.map(() => '?').join(','); where.push(`codigo_atendimento IN (${ph})`); params.push(...ids); }
    }

    const allowedIds = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) { where.push("1 = 0"); }
      else { const ph = allowedIds.map(() => '?').join(','); where.push(`codigo_atendimento IN (${ph})`); params.push(...allowedIds); }
    }

    const whereStr = `WHERE ${where.join(" AND ")}`;

    const horaRows = await dbAll(
      `SELECT CAST(substr(hora_chamada, 1, 2) AS INTEGER) as hora, COUNT(*) as total
       FROM operacao ${whereStr} GROUP BY hora`, params);
    const dowRows = await dbAll(
      `SELECT CAST(strftime('%w', data_impressao) AS INTEGER) as dow, COUNT(*) as total
       FROM operacao ${whereStr} GROUP BY dow`, params);

    const horaMap = {};
    horaRows.forEach(r => { if (r.hora !== null) horaMap[r.hora] = r.total; });
    const por_hora = Array.from({ length: 24 }, (_, h) => ({ hora: h, total: horaMap[h] || 0 }));

    const dowMap = {};
    dowRows.forEach(r => { if (r.dow !== null) dowMap[r.dow] = r.total; });
    const por_dia_semana = Array.from({ length: 7 }, (_, d) => ({ dow: d, total: dowMap[d] || 0 }));

    res.json({ por_hora, por_dia_semana });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
