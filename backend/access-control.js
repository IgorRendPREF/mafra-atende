// Centralizes the AD OU -> allowed atendimento mapping used by the dashboard
// service filters. Returns:
//   null      -> no filtering applies (AD disabled, no usuarioId, or ADMIN)
//   number[]  -> the codigo_atendimento ids this operator may see ([] = none)
const { dbGet, dbAll } = require('./db-helpers');
const { getConfigs } = require('./config-cache');

async function getAllowedAtendimentoIds(usuarioId) {
  const config = await getConfigs();
  if (config.ad_enabled !== '1' || !usuarioId) return null;

  const op = await dbGet("SELECT nome, ous FROM operador WHERE codigo = ?", [usuarioId]);
  if (!op || (op.nome || '').toUpperCase() === 'ADMIN') return null;

  let userOus = [];
  try { userOus = JSON.parse(op.ous || '[]'); } catch (e) { userOus = []; }
  const userOusUpper = userOus.map(ou => ou.toUpperCase().trim()).filter(Boolean);
  if (userOusUpper.length === 0) return [];

  const phs = userOusUpper.map(() => '?').join(',');
  // Comparação exata: ad_ou já é gravado em maiúsculas por routes/ad.js. Não usar
  // UPPER() do SQLite aqui — ele é ASCII-only e quebraria OUs acentuadas.
  const mappings = await dbAll(
    `SELECT codigo_atendimento FROM config_ad_ou_atendimento WHERE ad_ou IN (${phs})`,
    userOusUpper
  );
  return mappings.map(m => m.codigo_atendimento);
}

module.exports = { getAllowedAtendimentoIds };
