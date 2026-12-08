// Formatting guards shared across the backend.

// Service colors (designacao_cor) are stored as names like "AMARELO"/"VERMELHO".
// Some rows could be null; guard so .toLowerCase() never throws and clients
// always get a usable string.
function corSafe(cor) {
  return String(cor || 'cinza').toLowerCase();
}

module.exports = { corSafe };
