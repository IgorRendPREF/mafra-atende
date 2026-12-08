const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dbPath = process.env.MAFRA_DB_PATH || path.join(__dirname, 'epainel.db');
const legacyDbPath = path.join(__dirname, '../../e-PainelServidor/e-Painel.db');

// Check if legacy database exists and copy it to preserve history
if (!fs.existsSync(dbPath) && fs.existsSync(legacyDbPath)) {
  console.log('Detectado banco de dados do sistema legado. Copiando para preservar o histórico...');
  try {
    fs.copyFileSync(legacyDbPath, dbPath);
    console.log('Banco de dados legado copiado com sucesso.');
  } catch (err) {
    console.error('Erro ao copiar banco de dados legado:', err.message);
  }
}

const db = new sqlite3.Database(dbPath);

function initDb() {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      // 1. Create table: atendimento (if not exists)
      db.run(`
        CREATE TABLE IF NOT EXISTS atendimento (
          codigo INTEGER PRIMARY KEY AUTOINCREMENT,
          nome_principal VARCHAR(100) UNIQUE NOT NULL,
          nome_secundario VARCHAR(100),
          designacao_cor VARCHAR(30),
          cor_principal INTEGER,
          cor_secundaria INTEGER,
          contador_inicial VARCHAR(20) DEFAULT '1',
          contador_maximo VARCHAR(20) DEFAULT '9999',
          tecla_impressao CHAR(3),
          senha VARCHAR(100),
          som VARCHAR(255),
          numero VARCHAR(20),
          prefixo VARCHAR(20) NOT NULL,
          sufixo VARCHAR(20),
          botao VARCHAR(20),
          encaminhar INTEGER DEFAULT 0,
          chamar CHAR(3) DEFAULT 'SIM',
          imagem VARCHAR(255),
          nome_auxiliar VARCHAR(100)
        )
      `);

      // 2. Create table: operador (if not exists)
      db.run(`
        CREATE TABLE IF NOT EXISTS operador (
          codigo INTEGER PRIMARY KEY AUTOINCREMENT,
          nome VARCHAR(50) UNIQUE NOT NULL,
          senha VARCHAR(50),
          criado DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `, (err) => {
        if (!err) {
          db.all("PRAGMA table_info(operador)", (pragmaErr, columns) => {
            if (!pragmaErr && columns) {
              const hasOus = columns.some(col => col.name === 'ous');
              if (!hasOus) {
                db.run("ALTER TABLE operador ADD COLUMN ous TEXT", (alterErr) => {
                  if (alterErr) console.error("Erro ao adicionar coluna 'ous' na tabela 'operador':", alterErr.message);
                  else console.log("Coluna 'ous' adicionada com sucesso na tabela 'operador'.");
                });
              }
            }
          });
        }
      });

      // 3. Create table: operacao (if not exists)
      db.run(`
        CREATE TABLE IF NOT EXISTS operacao (
          codigo INTEGER PRIMARY KEY AUTOINCREMENT,
          codigo_operacao INTEGER,
          codigo_atendimento INTEGER,
          codigo_operador_impressao INTEGER,
          codigo_operador_chamada INTEGER,
          codigo_operador_encaminhamento INTEGER,
          guiche VARCHAR(20),
          senha VARCHAR(20),
          identidade VARCHAR(30),
          confirmacao VARCHAR(32),
          nome_associado VARCHAR(100),
          data_impressao DATETIME,
          hora_impressao CHAR(6),
          data_chamada DATETIME,
          hora_chamada CHAR(6),
          data_atendimento DATETIME,
          hora_atendimento CHAR(6),
          data_repeticao DATETIME,
          hora_repeticao CHAR(6),
          data_exclusao DATETIME,
          hora_exclusao CHAR(6),
          data_encaminhamento DATETIME,
          hora_encaminhamento CHAR(6),
          tempo_chamada INTEGER,
          tempo_atendimento INTEGER,
          qtde_repeticoes INTEGER DEFAULT 0,
          classificacao INTEGER,
          infoad VARCHAR
        )
      `);

      // 4. Create table: fila_senha (active queue)
      db.run(`
        CREATE TABLE IF NOT EXISTS fila_senha (
          codigo INTEGER PRIMARY KEY AUTOINCREMENT,
          senha VARCHAR NOT NULL,
          numero INTEGER NOT NULL,
          prefixo VARCHAR NOT NULL,
          sufixo VARCHAR,
          identidade VARCHAR,
          preferencial BOOLEAN DEFAULT 0,
          impressao_data DATETIME,
          impressao_hora VARCHAR,
          codigo_atendimento INTEGER NOT NULL,
          codigo_atendimento_historico VARCHAR,
          encaminhada BOOLEAN DEFAULT 0,
          chamado BOOLEAN DEFAULT 0,
          chamado_guiche VARCHAR,
          chamado_operador VARCHAR,
          chamado_historico VARCHAR,
          nome_associado VARCHAR,
          multiplas_filas VARCHAR,
          disponivel BOOLEAN DEFAULT 1,
          excluido BOOLEAN DEFAULT 0,
          excluido_guiche VARCHAR,
          excluido_operador VARCHAR,
          devolvido BOOLEAN DEFAULT 0,
          devolvido_guiche VARCHAR,
          devolvido_operador VARCHAR,
          devolvido_historico VARCHAR,
          parametros VARCHAR,
          FOREIGN KEY (codigo_atendimento) REFERENCES atendimento(codigo)
        )
      `);

      // 5. Create table: configuracao
      db.run(`
        CREATE TABLE IF NOT EXISTS configuracao (
          codigo INTEGER PRIMARY KEY AUTOINCREMENT,
          nome VARCHAR(50) UNIQUE,
          som VARCHAR(50),
          valor VARCHAR(255)
        )
      `);

      // 6. Create table: pesquisa_satisfacao
      db.run(`
        CREATE TABLE IF NOT EXISTS pesquisa_satisfacao (
          codigo INTEGER PRIMARY KEY AUTOINCREMENT,
          senha VARCHAR(20) NOT NULL,
          codigo_operacao INTEGER,
          operador VARCHAR(50),
          guiche VARCHAR(10),
          nota INTEGER CHECK(nota BETWEEN 1 AND 5),
          comentarios TEXT,
          data_hora DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // One satisfaction rating per attended ticket (operacao). NULL codigo_operacao
      // is allowed multiple times (SQLite treats NULLs as distinct), hence the partial predicate.
      db.run(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_ps_operacao
          ON pesquisa_satisfacao(codigo_operacao) WHERE codigo_operacao IS NOT NULL
      `);

      // 7. Create table: config_ad_ou_atendimento (AD OU to Service mapping)
      db.run(`
        CREATE TABLE IF NOT EXISTS config_ad_ou_atendimento (
          codigo INTEGER PRIMARY KEY AUTOINCREMENT,
          ad_ou VARCHAR(100) NOT NULL,
          codigo_atendimento INTEGER NOT NULL,
          FOREIGN KEY (codigo_atendimento) REFERENCES atendimento(codigo) ON DELETE CASCADE,
          UNIQUE(ad_ou, codigo_atendimento)
        )
      `);

      // Migrate: add icone column to atendimento if missing
      db.all("PRAGMA table_info(atendimento)", (pragmaErr, columns) => {
        if (!pragmaErr && columns) {
          const hasIcone = columns.some(col => col.name === 'icone');
          if (!hasIcone) {
            db.run("ALTER TABLE atendimento ADD COLUMN icone VARCHAR(80) DEFAULT 'fa-solid fa-ticket'", (alterErr) => {
              if (alterErr) console.error("Erro ao adicionar coluna 'icone':", alterErr.message);
              else console.log("[DB] Coluna 'icone' adicionada à tabela 'atendimento'.");
            });
          }
        }
      });

      // Migração aditiva: coluna audio_sequencia (sequência de áudio por serviço)
      db.all("PRAGMA table_info(atendimento)", (pragmaErr, cols) => {
        if (!pragmaErr && cols && !cols.some(c => c.name === 'audio_sequencia')) {
          db.run("ALTER TABLE atendimento ADD COLUMN audio_sequencia TEXT", (e) => {
            if (e) console.error("Erro ao adicionar coluna 'audio_sequencia':", e.message);
            else console.log("Coluna 'audio_sequencia' adicionada com sucesso.");
          });
        }
      });

      // Insert default operators if empty
      db.get("SELECT COUNT(*) as count FROM operador", (err, row) => {
        if (err) return reject(err);
        if (row.count === 0) {
          // Passwords seeded as bcrypt hashes — never store plaintext
          const adminHash = '$2b$10$4zr/6DXi.qilNvkJhjhuQe4oaTvMGrfM2EF8stp1lsArayJkHl30i';
          const op1Hash   = '$2b$10$l.PubraU.pfLk4faOrbQae/qgfk2rjXP4UOkVDqZHmgjMS/nh0ElW';
          db.run("INSERT INTO operador (nome, senha) VALUES (?, ?)", ['ADMIN', adminHash]);
          db.run("INSERT INTO operador (nome, senha) VALUES (?, ?)", ['OPERADOR1', op1Hash]);
        }
      });

      // Insert default services if empty
      db.get("SELECT COUNT(*) as count FROM atendimento", (err, row) => {
        if (err) return reject(err);
        if (row.count === 0) {
          db.run(
            "INSERT INTO atendimento (nome_principal, nome_secundario, designacao_cor, cor_principal, prefixo, contador_inicial, contador_maximo) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ['TRIBUTAÇÃO GERAL', 'TRIBUTAÇÃO GERAL', 'AMARELO', 65535, 'TG', '1', '999']
          );
          db.run(
            "INSERT INTO atendimento (nome_principal, nome_secundario, designacao_cor, cor_principal, prefixo, contador_inicial, contador_maximo) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ['TRIBUTAÇÃO PREFERENCIAL', 'TRIBUTAÇÃO PREFERENCIAL', 'AMARELO', 65535, 'TP', '1', '999']
          );
        }
      });

      db.get("SELECT COUNT(*) as count FROM configuracao", (err, row) => {
        if (err) return reject(err);
        if (row.count === 0) {
          db.run("INSERT INTO configuracao (nome, valor) VALUES (?, ?)", ['letreiro', 'Bem-vindo ao Mafra Atende!']);
          db.run("INSERT INTO configuracao (nome, valor) VALUES (?, ?)", ['vlc_url', '']);
          db.run("INSERT INTO configuracao (nome, valor) VALUES (?, ?)", ['tempo_alerta', '10']);
          // 'audio_sequencia' é semeado abaixo via INSERT OR IGNORE (fresh + bancos antigos)
        }
        // Banco legado usa 'parametro'; banco novo usa 'nome'. INSERT OR IGNORE não serve:
        // a coluna legada não tem UNIQUE, então duplicaria a linha a cada boot.
        db.all("PRAGMA table_info(configuracao)", (pErr, cols) => {
          if (pErr) return resolve();
          const col = (cols || []).some(c => c.name === 'nome') ? 'nome' : 'parametro';
          db.run(
            `INSERT INTO configuracao (${col}, valor)
             SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM configuracao WHERE ${col} = ?)`,
            ['audio_sequencia', JSON.stringify(['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}']), 'audio_sequencia'],
            (e) => {
              if (e) console.error("Erro ao semear 'audio_sequencia' em configuracao:", e.message);
              resolve();
            }
          );
        });
      });
    });
  });
}

module.exports = {
  db,
  initDb
};
