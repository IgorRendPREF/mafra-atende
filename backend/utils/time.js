// Time formatting helpers shared across the backend.

// Legacy HHMMSS string used by the operacao/fila_senha tables.
function getLegacyTime() {
  const d = new Date();
  const hour = String(d.getHours()).padStart(2, '0');
  const min  = String(d.getMinutes()).padStart(2, '0');
  const sec  = String(d.getSeconds()).padStart(2, '0');
  return `${hour}${min}${sec}`;
}

// Human-readable timestamp sent to clients for display.
function getDisplayDateTime() {
  const d = new Date();
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

module.exports = { getLegacyTime, getDisplayDateTime };
