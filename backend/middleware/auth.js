const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Resolve the JWT signing secret without ever hardcoding it:
//   1) JWT_SECRET env var, if set
//   2) backend/.jwt-secret file, if present
//   3) otherwise generate a random secret and persist it to that file
function resolveJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;

  const secretPath = path.join(__dirname, '..', '.jwt-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing) return existing;
    }
  } catch (e) { /* fall through to generation */ }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    console.log('[Auth] JWT_SECRET não definido; segredo aleatório gerado e salvo em backend/.jwt-secret');
  } catch (e) {
    console.warn('[Auth] Falha ao persistir segredo JWT; usando segredo em memória (tokens invalidam ao reiniciar):', e.message);
  }
  return generated;
}

const JWT_SECRET = resolveJwtSecret();
const JWT_EXPIRY = '12h';

function signToken(user) {
  return jwt.sign(
    { id: user.id, nome: user.nome, funcao: user.funcao, ous: user.ous || [] },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRY }
  );
}

function requireAuth(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // "Bearer <token>"
  if (!token) return res.status(401).json({ success: false, message: 'Não autenticado' });

  jwt.verify(token, JWT_SECRET, (err, payload) => {
    if (err) return res.status(401).json({ success: false, message: 'Token inválido ou expirado' });
    req.currentUser = payload;
    next();
  });
}

// Nao bloqueia: apenas identifica o chamador quando ha token valido. Usado por
// rotas que precisam continuar publicas (o painel de TV le /config sem login) mas
// devem esconder campos sensiveis de quem nao esta autenticado.
function optionalAuth(req, res, next) {
  const token = (req.headers['authorization'] || '').split(' ')[1];
  if (token) {
    try { req.currentUser = jwt.verify(token, JWT_SECRET); } catch (e) { /* segue anonimo */ }
  }
  next();
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.currentUser.funcao !== 'administrador') {
      return res.status(403).json({ success: false, message: 'Acesso restrito a administradores' });
    }
    next();
  });
}

module.exports = { signToken, requireAuth, requireAdmin, optionalAuth };
