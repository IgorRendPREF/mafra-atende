const express = require('express');
const router  = express.Router();
const { dbGet, dbAll, dbRun, getLegacyDate } = require('../db-helpers');

// 7. SATISFACTION SURVEY
router.get('/satisfacao/buscar-senha', async (req, res) => {
  const { senha } = req.query;
  if (!senha) return res.status(400).json({ error: 'Senha é obrigatória' });

  try {
    // Only resolve a ticket that was actually called and is from today.
    const ticketInfo = await dbGet(`
      SELECT o.codigo as operacao_id, o.senha, o.guiche, op.nome as operador_nome, a.nome_principal as servico_nome
      FROM operacao o
      LEFT JOIN operador op ON o.codigo_operador_chamada = op.codigo
      LEFT JOIN atendimento a ON o.codigo_atendimento = a.codigo
      WHERE o.senha = ? AND o.data_chamada IS NOT NULL AND date(o.data_impressao) = ?
      ORDER BY o.codigo DESC LIMIT 1
    `, [senha.toUpperCase(), getLegacyDate()]);

    if (!ticketInfo) {
      return res.status(404).json({ success: false, message: 'Senha não encontrada ou não atendida hoje.' });
    }

    // One rating per ticket: block if this operação was already rated.
    const existing = await dbGet(
      "SELECT codigo FROM pesquisa_satisfacao WHERE codigo_operacao = ?",
      [ticketInfo.operacao_id]
    );
    if (existing) {
      return res.status(409).json({ success: false, alreadyRated: true, message: 'Esta senha já foi avaliada. Obrigado!' });
    }

    res.json({ success: true, ticketInfo });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/satisfacao/avaliar', async (req, res) => {
  // operador/guiche/operacao_id NAO vem do body: eram gravados como enviados, entao
  // qualquer um podia atribuir uma nota 1 ao atendente que quisesse. Resolvemos pela
  // senha, do mesmo jeito que /satisfacao/buscar-senha ja faz.
  const { senha, nota, comentarios } = req.body;
  if (!senha || !nota) return res.status(400).json({ error: 'Senha e nota são obrigatórias' });
  const notaInt = parseInt(nota, 10);
  if (!(notaInt >= 1 && notaInt <= 5)) return res.status(400).json({ error: 'Nota deve ser entre 1 e 5' });

  try {
    const ticket = await dbGet(`
      SELECT o.codigo as operacao_id, o.guiche, op.nome as operador_nome
      FROM operacao o
      LEFT JOIN operador op ON o.codigo_operador_chamada = op.codigo
      WHERE o.senha = ? AND o.data_chamada IS NOT NULL AND date(o.data_impressao) = ?
      ORDER BY o.codigo DESC LIMIT 1
    `, [senha.toUpperCase(), getLegacyDate()]);
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Senha não encontrada ou não atendida hoje.' });
    }
    const operacao_id = ticket.operacao_id;
    const operador = ticket.operador_nome;
    const guiche = ticket.guiche;

    // Reject duplicates. Prefer the unique per-ticket id; fall back to senha+today
    // (senhas reset daily, so an identically-named senha from another day must not block).
    let existing;
    if (operacao_id) {
      existing = await dbGet("SELECT codigo FROM pesquisa_satisfacao WHERE codigo_operacao = ?", [operacao_id]);
    } else {
      existing = await dbGet(
        "SELECT codigo FROM pesquisa_satisfacao WHERE senha = ? AND date(data_hora, 'localtime') = date('now', 'localtime')",
        [senha.toUpperCase()]
      );
    }
    if (existing) {
      return res.status(409).json({ success: false, message: 'Esta senha já foi avaliada.' });
    }

    try {
      await dbRun(`
        INSERT INTO pesquisa_satisfacao (senha, codigo_operacao, operador, guiche, nota, comentarios)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [senha.toUpperCase(), operacao_id || null, operador || null, guiche || null, notaInt, comentarios || '']);
    } catch (e) {
      if (String(e && (e.message || e.code)).includes('UNIQUE')) {
        return res.status(409).json({ success: false, message: 'Esta senha já foi avaliada.' });
      }
      throw e;
    }

    res.json({ success: true, message: 'Avaliação registrada com sucesso!' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
