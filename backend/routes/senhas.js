const express = require('express');
const router  = express.Router();
const crypto  = require('crypto');
const { db }  = require('../db');
const { dbGet, dbAll, dbRun, getLegacyDate, emEsperaSQL } = require('../db-helpers');
const { broadcastStats, broadcastGuichesAtivos, isGuichePaused } = require('./atendimentos');
const { getLegacyTime, getDisplayDateTime } = require('../utils/time');
const { corSafe } = require('../utils/format');
const { getAllowedAtendimentoIds } = require('../access-control');
const { runExclusive } = require('../tx-lock');
const { requireAuth } = require('../middleware/auth');

// Dashboard sends classificacao as text; operacao.classificacao is INTEGER.
// Map the known labels to stable ids (0 = unknown/unset).
const CLASSIFICACAO_IDS = {
  'SUPORTE GERAL': 1,
  'INFORMAÇÃO/ORIENTAÇÃO': 2,
  'PAGAMENTO/RECEBIMENTO': 3,
  'RECLAMAÇÃO/SUGESTÃO': 4,
  'OUTROS': 5,
};
function classificacaoToId(value) {
  if (value == null) return 0;
  const asNum = parseInt(value, 10);
  if (!Number.isNaN(asNum)) return asNum; // already numeric
  return CLASSIFICACAO_IDS[String(value).trim().toUpperCase()] || 0;
}

// Fallback for tempo_chamada/tempo_atendimento when a stored timestamp can't be
// parsed (malformed data). 0 = "couldn't compute" — excluded from the > 0 stats averages.
const TEMPO_FALLBACK_S = 0;

let _io;

// Broadcast queue sizes to all clients
async function broadcastFilaStatus() {
  try {
    const list = await dbAll(`
      SELECT a.codigo as id, a.nome_principal as nome, COUNT(s.codigo) as total_espera
      FROM atendimento a
      LEFT JOIN fila_senha s ON s.codigo_atendimento = a.codigo AND ${emEsperaSQL('s.')}
      GROUP BY a.codigo
    `);
    _io.emit('fila-status', list);
  } catch (error) {
    console.error('Erro no broadcast de fila:', error.message);
  }
}

// 4. TICKET GENERATION (TOTEM)
router.post('/senhas/gerar', async (req, res) => {
  const { atendimentoId, nomeCliente, preferencial } = req.body;
  try {
    const service = await dbGet("SELECT * FROM atendimento WHERE codigo = ?", [atendimentoId]);
    if (!service) return res.status(404).json({ error: 'Serviço não encontrado' });

    const isPreferencial = preferencial === true || preferencial === 1
      || (service.nome_principal || '').toUpperCase().includes('PREFERENCIAL');

    const today = getLegacyDate();
    const impressaoHora = getLegacyTime();

    // [C-2] Atomic ticket generation — BEGIN IMMEDIATE + runExclusive prevent race conditions
    // and duplicate numbers. runExclusive serializes this transaction against the other
    // BEGIN IMMEDIATE block (chamar-proxima) on the shared connection so their BEGINs never
    // overlap (see the runExclusive note above).
    let result, nextNumber, identificador;
    await runExclusive(() => new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('BEGIN IMMEDIATE', (err) => { if (err) return reject(err); });
        db.get(
          "SELECT numero FROM fila_senha WHERE codigo_atendimento = ? AND date(impressao_data) = date('now', 'localtime') ORDER BY codigo DESC LIMIT 1",
          [atendimentoId],
          (err, lastTicket) => {
            if (err) { db.run('ROLLBACK'); return reject(err); }

            nextNumber = parseInt(service.contador_inicial) || 1;
            if (lastTicket) {
              nextNumber = lastTicket.numero + 1;
              if (nextNumber > (parseInt(service.contador_maximo) || 9999)) {
                nextNumber = parseInt(service.contador_inicial) || 1;
              }
            }

            const padNumber = String(nextNumber).padStart(3, '0');
            identificador = `${service.prefixo}${padNumber}`;

            db.run(
              "INSERT INTO fila_senha (senha, numero, prefixo, codigo_atendimento, chamado, disponivel, excluido, preferencial, impressao_data, impressao_hora, nome_associado) VALUES (?, ?, ?, ?, 0, 1, 0, ?, ?, ?, ?)",
              [identificador, nextNumber, service.prefixo, atendimentoId, isPreferencial ? 1 : 0, today, impressaoHora, nomeCliente || ''],
              function(err2) {
                if (err2) { db.run('ROLLBACK'); return reject(err2); }
                result = { lastID: this.lastID };

                const confirmacao = crypto.createHash('md5').update(`${identificador}-${today}-${impressaoHora}`).digest('hex').substring(0, 16);
                db.run(
                  "INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, identidade, confirmacao, nome_associado, data_impressao, hora_impressao, tempo_chamada, tempo_atendimento) VALUES (1, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)",
                  [atendimentoId, identificador, identificador, confirmacao, nomeCliente || '', today, impressaoHora],
                  (err3) => {
                    if (err3) { db.run('ROLLBACK'); return reject(err3); }
                    db.run('COMMIT', (err4) => { if (err4) return reject(err4); resolve(); });
                  }
                );
              }
            );
          }
        );
      });
    }));

    const ticket = {
      id: result.lastID,
      sigla: service.prefixo,
      numero: nextNumber,
      identificador,
      atendimento_id: atendimentoId,
      preferencial: isPreferencial,
      status: 'espera',
      data_criacao: getDisplayDateTime(),
      nome_cliente: nomeCliente || '',
      servico_nome: service.nome_principal,
      servico_cor: corSafe(service.designacao_cor)
    };

    _io.emit('nova-senha-espera', ticket);
    broadcastFilaStatus();
    res.json({ success: true, ticket });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. OPERATOR QUEUE CONTROL
router.get('/senhas/espera', requireAuth, async (req, res) => {
  try {
    // [M-3] Filter by today to avoid stale tickets from previous days
    let query = `
      SELECT s.codigo as id, s.senha as identificador, s.numero, s.prefixo as sigla,
             s.codigo_atendimento as atendimento_id, s.preferencial,
             'espera' as status, s.nome_associado as nome_cliente,
             a.nome_principal as servico_nome, a.designacao_cor as servico_cor
      FROM fila_senha s
      JOIN atendimento a ON s.codigo_atendimento = a.codigo
      WHERE ${emEsperaSQL('s.')}
    `;
    let params = [];

    // [M-2] AD filter (centralized)
    const allowed = await getAllowedAtendimentoIds(req.currentUser.id);
    if (allowed !== null) {
      if (allowed.length === 0) return res.json([]);
      const idPhs = allowed.map(() => '?').join(',');
      query += ` AND s.codigo_atendimento IN (${idPhs})`;
      params = allowed;
    }

    query += ` ORDER BY s.preferencial DESC, s.codigo ASC`;
    const senhas = await dbAll(query, params);
    senhas.forEach(s => {
      s.servico_cor = corSafe(s.servico_cor);
      s.preferencial = s.preferencial === 1 || s.preferencial === true;
    });
    res.json(senhas);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/senhas/ultimas', async (req, res) => {
  try {
    const ultimas = await dbAll(`
      SELECT o.codigo as id, o.senha as identificador, o.guiche, o.classificacao,
             'chamando' as status, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, COALESCE(a.som, 'chime') as som,
             (o.data_chamada || ' ' || substr(o.hora_chamada, 1, 2) || ':' || substr(o.hora_chamada, 3, 2)) as data_chamada
      FROM operacao o
      JOIN atendimento a ON o.codigo_atendimento = a.codigo
      WHERE o.data_chamada IS NOT NULL
      ORDER BY o.data_chamada DESC, o.hora_chamada DESC, o.codigo DESC
      LIMIT 10
    `);
    ultimas.forEach(s => { s.servico_cor = corSafe(s.servico_cor); });
    res.json(ultimas);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/senhas/guiches-ativos', async (req, res) => {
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
    res.json(ativos);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Call next ticket
router.post('/senhas/chamar-proxima', requireAuth, async (req, res) => {
  const { operadorId, guiche, atendimentosIds } = req.body;
  const observacao = String(req.body.observacao || '');
  try {
    if (!atendimentosIds || atendimentosIds.length === 0) {
      return res.status(400).json({ error: 'Nenhum serviço selecionado' });
    }
    if (isGuichePaused(guiche)) {
      return res.status(409).json({ success: false, message: 'Guichê pausado. Retome para chamar a próxima senha.' });
    }

    const permitidos = await getAllowedAtendimentoIds(req.currentUser.id);
    const idsAlvo = permitidos === null
      ? atendimentosIds
      : atendimentosIds.filter(id => permitidos.includes(Number(id)));
    if (idsAlvo.length === 0) {
      return res.status(403).json({ success: false, message: 'Sem permissão para os serviços selecionados.' });
    }

    const placeholders = idsAlvo.map(() => '?').join(',');

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    // 1. Get Operator name (before the transaction)
    const operator = await dbGet("SELECT nome FROM operador WHERE codigo = ?", [operadorId]);
    const operatorName = operator ? operator.nome : 'OPERADOR';

    // 2. Atomically select the next ticket and claim it (B2). BEGIN IMMEDIATE makes the
    //    select+update exclusive so two guichês can never grab the same senha; runExclusive
    //    serializes this against the gerar transaction so their BEGINs never overlap on the
    //    shared connection (see the runExclusive note above).
    let ticket = null;
    await runExclusive(() => new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('BEGIN IMMEDIATE', (err) => { if (err) return reject(err); });
        db.get(`
          SELECT s.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, a.audio_sequencia as audio_sequencia
          FROM fila_senha s
          JOIN atendimento a ON s.codigo_atendimento = a.codigo
          WHERE ${emEsperaSQL('s.')} AND s.codigo_atendimento IN (${placeholders})
          ORDER BY s.preferencial DESC, s.codigo ASC
          LIMIT 1
        `, idsAlvo, (selErr, row) => {
          if (selErr) { db.run('ROLLBACK'); return reject(selErr); }
          if (!row) { db.run('COMMIT', () => resolve()); return; }
          db.run(
            "UPDATE fila_senha SET chamado = 1, chamado_guiche = ?, chamado_operador = ? WHERE codigo = ?",
            [String(guiche), operatorName, row.codigo],
            (updErr) => {
              if (updErr) { db.run('ROLLBACK'); return reject(updErr); }
              db.run('COMMIT', (comErr) => { if (comErr) return reject(comErr); ticket = row; resolve(); });
            }
          );
        });
      });
    }));

    if (!ticket) {
      return res.json({ success: false, message: 'Nenhuma senha na fila de espera.' });
    }

    // 3. Update history log: operacao
    const opRecord = await dbGet(
      "SELECT codigo, data_impressao, hora_impressao FROM operacao WHERE senha = ? AND data_chamada IS NULL ORDER BY codigo DESC LIMIT 1",
      [ticket.senha]
    );

    let tempoChamada = 0;
    if (opRecord) {
      try {
        const printDt = new Date(`${opRecord.data_impressao}T${opRecord.hora_impressao.substring(0,2)}:${opRecord.hora_impressao.substring(2,4)}:${opRecord.hora_impressao.substring(4,6)}`);
        const callDt = new Date();
        tempoChamada = Math.max(0, Math.floor((callDt - printDt) / 1000));
      } catch (e) {
        tempoChamada = TEMPO_FALLBACK_S; // timestamp parse failed
      }

      await dbRun(
        "UPDATE operacao SET codigo_operador_chamada = ?, guiche = ?, data_chamada = ?, hora_chamada = ?, tempo_chamada = ? WHERE codigo = ?",
        [operadorId, String(guiche), today, nowTime, tempoChamada, opRecord.codigo]
      );
    } else {
      // Create one if print record didn't exist
      await dbRun(
        "INSERT INTO operacao (codigo_operacao, codigo_atendimento, codigo_operador_chamada, guiche, senha, data_chamada, hora_chamada, tempo_chamada) VALUES (1, ?, ?, ?, ?, ?, ?, 0)",
        [ticket.codigo_atendimento, operadorId, String(guiche), ticket.senha, today, nowTime]
      );
    }

    const resultTicket = {
      id: ticket.codigo,
      sigla: ticket.prefixo,
      numero: ticket.numero,
      identificador: ticket.senha,
      atendimento_id: ticket.codigo_atendimento,
      status: 'chamando',
      data_criacao: getDisplayDateTime(),
      nome_cliente: ticket.nome_associado || '',
      servico_nome: ticket.servico_nome,
      servico_cor: corSafe(ticket.servico_cor),
      guiche: guiche,
      audio_sequencia: ticket.audio_sequencia || null,
      observacao: observacao
    };

    // Emit event to Public Panel Web Client
    _io.emit('chamar-senha', resultTicket);
    broadcastFilaStatus();
    broadcastStats();
    broadcastGuichesAtivos();

    res.json({ success: true, ticket: resultTicket });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Recall current ticket
router.post('/senhas/chamar-novamente', requireAuth, async (req, res) => {
  const { ticketId } = req.body; // ticketId is code from fila_senha
  const observacao = String(req.body.observacao || '');
  try {
    const queueTicket = await dbGet("SELECT senha, chamado_guiche FROM fila_senha WHERE codigo = ?", [ticketId]);
    if (!queueTicket) return res.status(404).json({ error: 'Senha ativa não encontrada' });

    const ticket = await dbGet(`
      SELECT o.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, a.audio_sequencia as audio_sequencia
      FROM operacao o
      JOIN atendimento a ON o.codigo_atendimento = a.codigo
      WHERE o.senha = ?
      ORDER BY o.codigo DESC LIMIT 1
    `, [queueTicket.senha]);

    if (!ticket) return res.status(404).json({ error: 'Log da senha não encontrado' });

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    // Update repeat counters in operacao
    const reps = (ticket.qtde_repeticoes || 0) + 1;
    await dbRun(
      "UPDATE operacao SET data_repeticao = ?, hora_repeticao = ?, qtde_repeticoes = ? WHERE codigo = ?",
      [today, nowTime, reps, ticket.codigo]
    );

    const resultTicket = {
      id: ticketId,
      sigla: ticket.senha.substring(0, 2),
      numero: parseInt(ticket.senha.substring(2)) || 0,
      identificador: ticket.senha,
      atendimento_id: ticket.codigo_atendimento,
      status: 'chamando',
      data_criacao: getDisplayDateTime(),
      servico_nome: ticket.servico_nome,
      servico_cor: corSafe(ticket.servico_cor),
      guiche: queueTicket.chamado_guiche,
      audio_sequencia: ticket.audio_sequencia || null,
      observacao: observacao
    };

    // Emit event to Public Panel
    _io.emit('chamar-senha', resultTicket);
    broadcastStats();
    broadcastGuichesAtivos();

    res.json({ success: true, ticket: resultTicket });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Set ticket as Ongoing (start attending)
router.post('/senhas/iniciar-atendimento', requireAuth, async (req, res) => {
  const { ticketId } = req.body;
  try {
    const queueTicket = await dbGet(
      "SELECT senha, codigo_atendimento FROM fila_senha WHERE codigo = ? AND chamado = 1 AND disponivel = 1 AND excluido = 0",
      [ticketId]
    );
    if (!queueTicket) return res.status(404).json({ error: 'Senha ativa não encontrada' });

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    // Serializado junto com gerar/chamar-proxima: a conexao sqlite e compartilhada,
    // entao uma escrita solta feita enquanto outra rota esta com BEGIN aberto era
    // desfeita no ROLLBACK dela — o operador via sucesso e a senha voltava pra fila.
    await runExclusive(async () => {
    // Find in operacao and set data_atendimento (representing ongoing start)
    const op = await dbGet(
      "SELECT codigo FROM operacao WHERE senha = ? AND codigo_atendimento = ? ORDER BY codigo DESC LIMIT 1",
      [queueTicket.senha, queueTicket.codigo_atendimento]
    );
    if (op) {
      await dbRun(
        "UPDATE operacao SET data_atendimento = ?, hora_atendimento = ? WHERE codigo = ?",
        [today, nowTime, op.codigo]
      );
    }
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Conclude service
router.post('/senhas/concluir', requireAuth, async (req, res) => {
  const { ticketId, classificacao } = req.body;
  try {
    const queueTicket = await dbGet(
      "SELECT senha, codigo_atendimento FROM fila_senha WHERE codigo = ? AND chamado = 1 AND disponivel = 1 AND excluido = 0",
      [ticketId]
    );
    if (!queueTicket) return res.status(404).json({ error: 'Senha ativa não encontrada' });

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    // Serializado junto com gerar/chamar-proxima: a conexao sqlite e compartilhada,
    // entao uma escrita solta feita enquanto outra rota esta com BEGIN aberto era
    // desfeita no ROLLBACK dela — o operador via sucesso e a senha voltava pra fila.
    await runExclusive(async () => {
    // 1. Remove from active queue (fila_senha)
    await dbRun("UPDATE fila_senha SET disponivel = 0 WHERE codigo = ?", [ticketId]);

    // 2. Conclude in history log (operacao)
    const op = await dbGet(
      "SELECT * FROM operacao WHERE senha = ? AND codigo_atendimento = ? ORDER BY codigo DESC LIMIT 1",
      [queueTicket.senha, queueTicket.codigo_atendimento]
    );

    if (op) {
      // Calculate service duration
      let tempoAtendimento = 0;
      try {
        const startDt = new Date(`${op.data_atendimento || op.data_chamada}T${(op.hora_atendimento || op.hora_chamada).substring(0,2)}:${(op.hora_atendimento || op.hora_chamada).substring(2,4)}:${(op.hora_atendimento || op.hora_chamada).substring(4,6)}`);
        const endDt = new Date();
        tempoAtendimento = Math.max(0, Math.floor((endDt - startDt) / 1000));
      } catch (e) {
        tempoAtendimento = TEMPO_FALLBACK_S; // timestamp parse failed
      }

      await dbRun(
        "UPDATE operacao SET codigo_operacao = 2, tempo_atendimento = ?, classificacao = ? WHERE codigo = ?",
        [tempoAtendimento, classificacaoToId(classificacao), op.codigo]
      );
    }
    });

    broadcastFilaStatus();
    broadcastStats();
    broadcastGuichesAtivos();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Mark client as absent
router.post('/senhas/ausente', requireAuth, async (req, res) => {
  const { ticketId } = req.body;
  try {
    const queueTicket = await dbGet(
      "SELECT senha, codigo_atendimento FROM fila_senha WHERE codigo = ? AND chamado = 1 AND disponivel = 1 AND excluido = 0",
      [ticketId]
    );
    if (!queueTicket) return res.status(404).json({ error: 'Senha ativa não encontrada' });

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    // Serializado junto com gerar/chamar-proxima: a conexao sqlite e compartilhada,
    // entao uma escrita solta feita enquanto outra rota esta com BEGIN aberto era
    // desfeita no ROLLBACK dela — o operador via sucesso e a senha voltava pra fila.
    await runExclusive(async () => {
    // 1. Remove from active queue: fila_senha
    await dbRun("UPDATE fila_senha SET disponivel = 0 WHERE codigo = ?", [ticketId]);

    // 2. Mark as absent/excluido in history log: operacao
    const op = await dbGet(
      "SELECT codigo FROM operacao WHERE senha = ? AND codigo_atendimento = ? ORDER BY codigo DESC LIMIT 1",
      [queueTicket.senha, queueTicket.codigo_atendimento]
    );
    if (op) {
      await dbRun(
        "UPDATE operacao SET codigo_operacao = 3, data_exclusao = ?, hora_exclusao = ? WHERE codigo = ?",
        [today, nowTime, op.codigo]
      );
    }
    });

    broadcastFilaStatus();
    broadcastStats();
    broadcastGuichesAtivos();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Forward ticket to another queue
router.post('/senhas/encaminhar', requireAuth, async (req, res) => {
  const { ticketId, novoAtendimentoId } = req.body;
  try {
    const queueTicket = await dbGet(
      "SELECT senha, codigo_atendimento, chamado_operador, chamado_guiche FROM fila_senha WHERE codigo = ? AND chamado = 1 AND disponivel = 1 AND excluido = 0",
      [ticketId]
    );
    if (!queueTicket) return res.status(404).json({ error: 'Senha ativa não encontrada' });

    const service = await dbGet("SELECT * FROM atendimento WHERE codigo = ?", [novoAtendimentoId]);
    if (!service) return res.status(404).json({ error: 'Serviço de destino não encontrado' });

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    let nextNumber, identificador, novoId;
    await runExclusive(async () => {
    await dbRun('BEGIN IMMEDIATE');
    try {
    // 1. Conclude current ticket in fila_senha and operacao
    await dbRun("UPDATE fila_senha SET disponivel = 0 WHERE codigo = ?", [ticketId]);
    const op = await dbGet(
      "SELECT * FROM operacao WHERE senha = ? AND codigo_atendimento = ? ORDER BY codigo DESC LIMIT 1",
      [queueTicket.senha, queueTicket.codigo_atendimento]
    );
    if (op) {
      let tempoAtendimento = 0;
      try {
        const startDt = new Date(`${op.data_atendimento || op.data_chamada}T${(op.hora_atendimento || op.hora_chamada).substring(0,2)}:${(op.hora_atendimento || op.hora_chamada).substring(2,4)}:${(op.hora_atendimento || op.hora_chamada).substring(4,6)}`);
        tempoAtendimento = Math.max(0, Math.floor((new Date() - startDt) / 1000));
      } catch (e) {
        tempoAtendimento = TEMPO_FALLBACK_S; // timestamp parse failed
      }
      await dbRun(
        "UPDATE operacao SET codigo_operacao = 2, tempo_atendimento = ? WHERE codigo = ?",
        [tempoAtendimento, op.codigo]
      );
    }

    // 2. Create new forwarded ticket in fila_senha and operacao
    const lastTicket = await dbGet(
      "SELECT numero FROM fila_senha WHERE codigo_atendimento = ? AND date(impressao_data) = date('now', 'localtime') ORDER BY codigo DESC LIMIT 1",
      [novoAtendimentoId]
    );

    nextNumber = parseInt(service.contador_inicial) || 1;
    if (lastTicket) {
      nextNumber = lastTicket.numero + 1;
      if (nextNumber > (parseInt(service.contador_maximo) || 9999)) {
        nextNumber = parseInt(service.contador_inicial) || 1;
      }
    }

    const padNumber = String(nextNumber).padStart(3, '0');
    identificador = `${service.prefixo}${padNumber}`;

    // Insert active queue
    const result = await dbRun(
      "INSERT INTO fila_senha (senha, numero, prefixo, codigo_atendimento, chamado, disponivel, excluido, impressao_data, impressao_hora, encaminhada) VALUES (?, ?, ?, ?, 0, 1, 0, ?, ?, 1)",
      [identificador, nextNumber, service.prefixo, novoAtendimentoId, today, nowTime]
    );

    // Insert history
    const confirmacao = crypto.createHash('md5').update(`${identificador}-${getLegacyDate()}-${nowTime}`).digest('hex').substring(0, 16);
    await dbRun(
      "INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, identidade, confirmacao, data_impressao, hora_impressao, data_encaminhamento, hora_encaminhamento) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)",
      [novoAtendimentoId, identificador, identificador, confirmacao, today, nowTime, today, nowTime]
    );
    novoId = result.lastID;
      await dbRun('COMMIT');
    } catch (e) {
      await dbRun('ROLLBACK');
      throw e;
    }
    });

    const newTicket = {
      id: novoId,
      sigla: service.prefixo,
      numero: nextNumber,
      identificador,
      atendimento_id: novoAtendimentoId,
      status: 'espera',
      data_criacao: getDisplayDateTime(),
      servico_nome: service.nome_principal,
      servico_cor: corSafe(service.designacao_cor)
    };

    _io.emit('nova-senha-espera', newTicket);
    broadcastFilaStatus();
    broadcastStats();
    broadcastGuichesAtivos();

    res.json({ success: true, newTicket });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = (io) => {
  _io = io;
  return router;
};
module.exports.broadcastFilaStatus = () => broadcastFilaStatus();
