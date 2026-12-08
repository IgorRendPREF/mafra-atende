const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { initDb } = require('./db');
const { dbGet, dbAll, dbRun, getLegacyDate, emEsperaSQL } = require('./db-helpers');
const { getLegacyTime, getDisplayDateTime } = require('./utils/time');
const { corSafe } = require('./utils/format');
const { runExclusive } = require('./tx-lock');
const { router: authRouter } = require('./routes/auth');

const app = express();
// Atrás do nginx (1 hop): faz o express usar o X-Forwarded-For como req.ip,
// pra o rate-limit do login (routes/auth.js) enxergar o IP real do cliente
// em vez de 127.0.0.1 (o nginx). Sem isso, todos compartilham o mesmo balde.
app.set('trust proxy', 1);
const server = http.createServer(app);
// Sem CORS liberado: todo consumidor da API e uma pagina servida por este mesmo
// servidor (os clientes Electron fazem loadURL(serverUrl + '/...')), logo same-origin.
// Com origin:'*' qualquer site aberto pelo operador conseguia chamar a API no lugar dele.
const io = socketIo(server);
app.use(express.json());

const atendimentosRouter = require('./routes/atendimentos')(io);
const { broadcastStats, broadcastGuichesAtivos } = require('./routes/atendimentos');
app.use('/api', atendimentosRouter);

const senhasRouter = require('./routes/senhas')(io);
const { broadcastFilaStatus } = require('./routes/senhas');
app.use('/api', senhasRouter);
app.use('/api', require('./routes/config'));
app.use('/api', require('./routes/relatorios'));
app.use('/api', require('./routes/satisfacao'));
app.use('/api', require('./routes/ad'));
app.use('/api', require('./routes/audios'));

const PORT = process.env.PORT || 8059; // Using legacy web port 8059

// In-memory mapping of client IP -> set of ATD IDs
const clientRegistrations = {};

// Launch TCP server on port 6502 for legacy client handshake
const tcpServer = net.createServer((socket) => {
  const clientIp = socket.remoteAddress;
  console.log(`[TCP] Cliente conectado de: ${clientIp}`);

  socket.on('data', (data) => {
    const text = data.toString('utf-8');
    console.log(`[TCP] Recebido de ${clientIp}: ${text.trim()}`);

    // Match EP@CMD;ATD;X;%FDM%
    const atdMatch = text.match(/EP@CMD;ATD;(\d+);/);
    if (atdMatch) {
      const atdId = parseInt(atdMatch[1], 10);
      if (!clientRegistrations[clientIp]) {
        clientRegistrations[clientIp] = new Set();
      }
      clientRegistrations[clientIp].add(atdId);
      console.log(`[TCP] IP ${clientIp} registrou atendimento: ${atdId}`);

      // Respond with legacy packet format: LISTA DE ATENDIMENTOS;X
      socket.write(`LISTA DE ATENDIMENTOS;${atdId}\r\n`);
    }
  });

  socket.on('end', () => {
    console.log(`[TCP] Cliente desconectado: ${clientIp}`);
    delete clientRegistrations[clientIp]; // [A-5] prevent memory leak
  });

  socket.on('error', (err) => {
    console.error(`[TCP] Erro no socket do cliente ${clientIp}:`, err.message);
  });
});

// Serve static frontend files
app.use(express.static(path.join(__dirname, '../frontend')));
app.use('/wave', express.static(path.join(__dirname, '../wave')));

// Serve Font Awesome locally (LAN fallback — no CDN dependency)
app.use('/vendor/fa', express.static(path.join(__dirname, '../node_modules/@fortawesome/fontawesome-free')));

// Serve Chart.js locally (LAN — no CDN dependency)
app.use('/vendor/chartjs', express.static(path.join(__dirname, '../node_modules/chart.js/dist')));

// Auth routes (login, logout, /me, SSO, operators list)
app.use('/api', authRouter);

// Legacy client HTTP GET endpoints for backward compatibility with e-PainelServidor
app.get('/e-painel', async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || '';
  const isLocalhost = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(clientIp);
  if (!isLocalhost) {
    console.warn(`[e-painel] Acesso remoto bloqueado de: ${clientIp}`);
    return res.status(403).send('ACESSO NEGADO');
  }

  const { acao, atd, guiche, ope, txtgch, sen, id, cdc, clas, nme, ifad } = req.query;
  console.log(`[HTTP Legacy] Comando recebido: acao=${acao} de ${clientIp}`);

  try {
    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    if (acao === 'cnx') {
      res.send('ON');
    } else if (acao === 'see') {
      // 1. Get operator's registered ATD IDs (from TCP registration)
      let atdIds = [];
      if (clientRegistrations[clientIp]) {
        atdIds = Array.from(clientRegistrations[clientIp]);
      } else {
        // Fallback: query all atendimentos
        const services = await dbAll("SELECT codigo FROM atendimento");
        atdIds = services.map(s => s.codigo);
      }

      if (atdIds.length === 0) {
        return res.send('FILA LIMPA;');
      }

      // Check if there is any pending ticket in queue for these atendimentos
      const placeholders = atdIds.map(() => '?').join(',');
      const nextTicket = await dbGet(`
        SELECT senha FROM fila_senha 
        WHERE disponivel = 1 AND chamado = 0 AND excluido = 0 AND codigo_atendimento IN (${placeholders})
        ORDER BY codigo ASC LIMIT 1
      `, atdIds);

      if (nextTicket) {
        res.send(`${nextTicket.senha};`);
      } else {
        res.send('FILA LIMPA;');
      }
    } else if (acao === 'imp') {
      // Print ticket (totem)
      const serviceId = parseInt(atd, 10);
      const service = await dbGet("SELECT * FROM atendimento WHERE codigo = ?", [serviceId]);
      if (!service) return res.status(404).send('Serviço não encontrado');

      let nextNumber, identificador;
      await runExclusive(async () => {
        const lastTicket = await dbGet(
          "SELECT numero FROM fila_senha WHERE codigo_atendimento = ? AND date(impressao_data) = date('now', 'localtime') ORDER BY codigo DESC LIMIT 1",
          [serviceId]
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
        const confirmacao = crypto.createHash('md5').update(`${identificador}-${today}-${nowTime}`).digest('hex').substring(0, 16);

        // Atomic: both inserts or neither, so a mid-failure can't orphan a fila_senha row.
        await dbRun('BEGIN IMMEDIATE');
        try {
          await dbRun(
            "INSERT INTO fila_senha (senha, numero, prefixo, codigo_atendimento, chamado, disponivel, excluido, impressao_data, impressao_hora, nome_associado) VALUES (?, ?, ?, ?, 0, 1, 0, ?, ?, ?)",
            [identificador, nextNumber, service.prefixo, serviceId, today, nowTime, nme || '']
          );
          await dbRun(
            "INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, identidade, confirmacao, nome_associado, data_impressao, hora_impressao) VALUES (1, ?, ?, ?, ?, ?, ?, ?)",
            [serviceId, identificador, identificador, confirmacao, nme || '', today, nowTime]
          );
          await dbRun('COMMIT');
        } catch (e) {
          await dbRun('ROLLBACK');
          throw e;
        }
      });

      const resultTicket = {
        id: identificador,
        sigla: service.prefixo,
        numero: nextNumber,
        identificador,
        atendimento_id: serviceId,
        status: 'espera',
        data_criacao: getDisplayDateTime(),
        nome_cliente: nme || '',
        servico_nome: service.nome_principal,
        servico_cor: corSafe(service.designacao_cor)
      };

      io.emit('nova-senha-espera', resultTicket);
      broadcastFilaStatus();

      res.send(`impressao: ${identificador}`);
    } else if (acao === 'prx') {
      // Call next ticket
      const serviceId = parseInt(atd, 10);
      let ticket;

      // Selecionar e marcar como chamada precisa ser atomico: com o await no meio,
      // este caminho legado e o /senhas/chamar-proxima da web entregavam a MESMA
      // senha para dois guiches. runExclusive serializa contra gerar/chamar-proxima.
      // 'sen' aqui e "chame esta senha a seguir" — repeticao tem a acao 'rep' propria,
      // entao a senha alvo tambem tem que estar ainda nao chamada e ser de hoje.
      await runExclusive(async () => {
        if (sen) {
          ticket = await dbGet(`
            SELECT s.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, a.audio_sequencia as audio_sequencia
            FROM fila_senha s
            JOIN atendimento a ON s.codigo_atendimento = a.codigo
            WHERE s.senha = ? AND ${emEsperaSQL('s.')}
            LIMIT 1
          `, [sen]);
        } else {
          ticket = await dbGet(`
            SELECT s.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, a.audio_sequencia as audio_sequencia
            FROM fila_senha s
            JOIN atendimento a ON s.codigo_atendimento = a.codigo
            WHERE ${emEsperaSQL('s.')} AND s.codigo_atendimento = ?
            ORDER BY s.codigo ASC LIMIT 1
          `, [serviceId]);
        }
        if (!ticket) return;
        await dbRun(
          "UPDATE fila_senha SET chamado = 1, chamado_guiche = ?, chamado_operador = ? WHERE codigo = ? AND chamado = 0",
          [String(guiche), ope || 'OPERADOR', ticket.codigo]
        );
      });

      if (!ticket) {
        return res.send('FILA LIMPA;');
      }

      // Update history log: operacao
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
          tempoChamada = 30;
        }

        await dbRun(
          "UPDATE operacao SET codigo_operador_chamada = ?, guiche = ?, data_chamada = ?, hora_chamada = ?, tempo_chamada = ? WHERE codigo = ?",
          [ope || 'OPERADOR', String(guiche), today, nowTime, tempoChamada, opRecord.codigo]
        );
      } else {
        await dbRun(
          "INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, data_chamada, hora_chamada, guiche, tempo_chamada) VALUES (1, ?, ?, ?, ?, ?, 0)",
          [ticket.codigo_atendimento, ticket.senha, today, nowTime, String(guiche)]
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
        audio_sequencia: ticket.audio_sequencia || null
      };

      io.emit('chamar-senha', resultTicket);
      broadcastFilaStatus();
      broadcastStats();
      broadcastGuichesAtivos();

      res.send(`${ticket.senha};`);
    } else if (acao === 'rep') {
      // Repeat last called ticket for this guiche
      const queueTicket = await dbGet(
        "SELECT codigo, senha, chamado_guiche FROM fila_senha WHERE chamado_guiche = ? AND chamado = 1 AND disponivel = 1 ORDER BY codigo DESC LIMIT 1",
        [String(guiche)]
      );

      if (!queueTicket) return res.send('FILA LIMPA;');

      const ticket = await dbGet(`
        SELECT o.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, a.audio_sequencia as audio_sequencia
        FROM operacao o
        JOIN atendimento a ON o.codigo_atendimento = a.codigo
        WHERE o.senha = ?
        ORDER BY o.codigo DESC LIMIT 1
      `, [queueTicket.senha]);

      if (!ticket) return res.send('FILA LIMPA;');

      const reps = (ticket.qtde_repeticoes || 0) + 1;
      await dbRun(
        "UPDATE operacao SET data_repeticao = ?, hora_repeticao = ?, qtde_repeticoes = ? WHERE codigo = ?",
        [today, nowTime, reps, ticket.codigo]
      );

      const resultTicket = {
        id: queueTicket.codigo,
        sigla: ticket.senha.substring(0, 2),
        numero: parseInt(ticket.senha.substring(2)) || 0,
        identificador: ticket.senha,
        atendimento_id: ticket.codigo_atendimento,
        status: 'chamando',
        data_criacao: getDisplayDateTime(),
        servico_nome: ticket.servico_nome,
        servico_cor: corSafe(ticket.servico_cor),
        guiche: queueTicket.chamado_guiche,
        audio_sequencia: ticket.audio_sequencia || null
      };

      io.emit('chamar-senha', resultTicket);
      broadcastStats();
      broadcastGuichesAtivos();

      res.send(`${ticket.senha};`);
    } else if (acao === 'con') {
      // Conclude ticket
      let targetSenha = sen;
      if (!targetSenha) {
        const activeForGuiche = await dbGet(
          "SELECT senha FROM fila_senha WHERE chamado_guiche = ? AND chamado = 1 AND disponivel = 1 ORDER BY codigo DESC LIMIT 1",
          [String(guiche)]
        );
        if (activeForGuiche) {
          targetSenha = activeForGuiche.senha;
        }
      }

      if (targetSenha) {
        const queueTicket = await dbGet("SELECT codigo, senha FROM fila_senha WHERE senha = ? AND disponivel = 1 LIMIT 1", [targetSenha]);
        if (queueTicket) {
          await dbRun("UPDATE fila_senha SET disponivel = 0 WHERE codigo = ?", [queueTicket.codigo]);

          const op = await dbGet("SELECT * FROM operacao WHERE senha = ? ORDER BY codigo DESC LIMIT 1", [queueTicket.senha]);
          if (op) {
            let tempoAtendimento = 0;
            try {
              const startDt = new Date(`${op.data_atendimento || op.data_chamada}T${(op.hora_atendimento || op.hora_chamada).substring(0,2)}:${(op.hora_atendimento || op.hora_chamada).substring(2,4)}:${(op.hora_atendimento || op.hora_chamada).substring(4,6)}`);
              const endDt = new Date();
              tempoAtendimento = Math.max(0, Math.floor((endDt - startDt) / 1000));
            } catch (e) {
              tempoAtendimento = 60;
            }

            await dbRun(
              "UPDATE operacao SET codigo_operacao = 2, tempo_atendimento = ?, classificacao = ?, infoad = ?, nome_associado = ? WHERE codigo = ?",
              [tempoAtendimento, parseInt(clas, 10) || 0, ifad || '', nme || '', op.codigo]
            );
          }
        }
      }
      broadcastFilaStatus();
      res.send('ON');
    } else if (acao === 'del') {
      // Delete/mark absent
      let targetSenha = sen;
      if (!targetSenha) {
        const activeForGuiche = await dbGet(
          "SELECT senha FROM fila_senha WHERE chamado_guiche = ? AND chamado = 1 AND disponivel = 1 ORDER BY codigo DESC LIMIT 1",
          [String(guiche)]
        );
        if (activeForGuiche) {
          targetSenha = activeForGuiche.senha;
        }
      }

      if (targetSenha) {
        const queueTicket = await dbGet("SELECT codigo, senha FROM fila_senha WHERE senha = ? AND disponivel = 1 LIMIT 1", [targetSenha]);
        if (queueTicket) {
          await dbRun("UPDATE fila_senha SET disponivel = 0, excluido = 1, excluido_guiche = ?, excluido_operador = ? WHERE codigo = ?", [String(guiche), ope || '', queueTicket.codigo]);

          const op = await dbGet("SELECT codigo FROM operacao WHERE senha = ? ORDER BY codigo DESC LIMIT 1", [queueTicket.senha]);
          if (op) {
            await dbRun(
              "UPDATE operacao SET codigo_operacao = 3, data_exclusao = ?, hora_exclusao = ? WHERE codigo = ?",
              [today, nowTime, op.codigo]
            );
          }
        }
      }
      broadcastFilaStatus();
      res.send('ON');
    } else if (acao === 'emx') {
      res.send('tentativa de nova instancia ser executada');
    } else {
      res.send('FILA LIMPA;');
    }
  } catch (error) {
    console.error(`[HTTP Legacy] Erro ao processar comando legacy ${acao}:`, error.message);
    res.status(500).send('OFF');
  }
});

// Endpoint for displaying active queue as HTML for the legacy web layout iframe
app.get('/senhasemespera', async (req, res) => {
  try {
    const list = await dbAll(`
      SELECT s.senha, a.nome_principal as servico
      FROM fila_senha s
      JOIN atendimento a ON s.codigo_atendimento = a.codigo
      WHERE s.disponivel = 1 AND s.chamado = 0 AND s.excluido = 0
      ORDER BY s.codigo ASC
    `);
    
    let html = `<html><head><meta http-equiv="refresh" content="5"><title>Senhas em Espera</title></head><body style="font-family: Arial, sans-serif; background: #001f3f; color: #fff; text-align: center; margin: 0; padding: 10px;">`;
    html += `<h4 style="margin: 5px 0;">Senhas em Espera</h4>`;
    if (list.length === 0) {
      html += `<p style="font-size: 13px; color: #ccc;">Fila limpa</p>`;
    } else {
      html += `<table border="1" cellpadding="3" style="margin: 0 auto; border-collapse: collapse; width: 95%; font-size: 13px; border-color: #333;">`;
      html += `<tr style="background: #002b5c;"><th>Senha</th><th>Serviço</th></tr>`;
      list.forEach(item => {
        html += `<tr><td><strong>${item.senha}</strong></td><td>${item.servico}</td></tr>`;
      });
      html += `</table>`;
    }
    html += `</body></html>`;
    res.send(html);
  } catch (error) {
    res.status(500).send(error.message);
  }
});

// Endpoint for the legacy index page iframe
app.get('/mensagens', (req, res) => {
  res.send('<html><body style="font-family: Arial, sans-serif; background: #001f3f; color: #a0c0f0; font-size: 11px; margin: 0; padding: 5px; text-align: center;">Servidor Mafra Atende Node.js ativo e operacional.</body></html>');
});

// Endpoint for legacy report redirection
app.get('/e-painel-relat', (req, res) => {
  res.redirect('/relatorios.html');
});


// Websocket logic
io.on('connection', (socket) => {
  console.log('Cliente conectado ao WebSocket:', socket.id);

  // [B-4] painelSockets was dead code (never read) — removed
  socket.on('registrar-painel', () => {
    console.log('Painel público registrado:', socket.id);
  });

  socket.on('disconnect', () => {
    console.log('Cliente desconectado do WebSocket:', socket.id);
  });
});

// Um reject solto (callbacks ldapjs, eventos net, cron) derruba o processo inteiro
// no Node 22. Aqui o servidor de senhas vale mais de pe do que morto: loga e segue.
process.on('unhandledRejection', (reason) => {
  console.error('[Processo] Promise rejeitada sem tratamento:', reason && reason.stack || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Processo] Excecao nao capturada:', err && err.stack || err);
});

// Start Database & Web Server — only when run directly (not when imported by tests)
if (require.main === module) {
  const shutdown = (sinal) => {
    console.log(`[Processo] ${sinal} recebido — encerrando.`);
    server.close(() => {
      const { db } = require('./db');
      db.close(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5000).unref(); // nao trava se um socket ficar preso
  };
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  require('../scripts/backup'); // starts cron schedule

  // A porta legada é opcional; o servidor HTTP não é. Sem este handler, um EADDRINUSE
  // em 6502 vira 'error' não tratado e mata o processo antes de server.listen(PORT).
  tcpServer.on('error', (e) => {
    console.error(`[TCP] Porta 6502 indisponível (${e.code}) — cliente legado desabilitado. HTTP segue normal.`);
  });
  tcpServer.listen(6502, '0.0.0.0', () => {
    console.log('[TCP] Servidor TCP rodando na porta 6502 (porta do cliente legada)');
  });

  initDb()
    .then(async () => {
      console.log('Banco de dados inicializado com sucesso.');

      // [A-4] Recovery: reset tickets stuck in 'called' state after server crash/restart
      try {
        const stuck = await dbRun(
          `UPDATE fila_senha SET chamado=0, chamado_guiche=NULL, chamado_operador=NULL, chamado_historico=NULL
           WHERE chamado=1 AND disponivel=1 AND excluido=0`
        );
        if (stuck.changes > 0) {
          console.log(`[Recovery] ${stuck.changes} ticket(s) travado(s) resetado(s) para a fila.`);
        }
      } catch (e) {
        console.error('[Recovery] Erro ao resetar tickets travados:', e.message);
      }

      // [A-3] Create performance indexes if not already present
      const indexes = [
        'CREATE INDEX IF NOT EXISTS idx_fila_status ON fila_senha(disponivel, chamado, excluido)',
        'CREATE INDEX IF NOT EXISTS idx_fila_atd ON fila_senha(codigo_atendimento)',
        'CREATE INDEX IF NOT EXISTS idx_fila_data ON fila_senha(impressao_data)',
        'CREATE INDEX IF NOT EXISTS idx_op_data ON operacao(data_impressao)',
        'CREATE INDEX IF NOT EXISTS idx_op_atd ON operacao(codigo_atendimento)',
        'CREATE INDEX IF NOT EXISTS idx_op_senha ON operacao(senha)',
        'CREATE INDEX IF NOT EXISTS idx_operador_nome ON operador(nome)',
      ];
      for (const sql of indexes) {
        try { await dbRun(sql); } catch (e) { /* index already exists — safe to ignore */ }
      }
      console.log('[DB] Índices verificados/criados.');

      server.listen(PORT, () => {
        console.log(`Servidor rodando em: http://localhost:${PORT}`);
      });
    })
    .catch(err => {
      console.error('Erro ao inicializar o banco de dados:', err);
    });
}

module.exports = { app, server, io };
