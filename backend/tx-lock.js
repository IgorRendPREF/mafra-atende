// Serializes ticket-generating DB transactions on the shared sqlite connection so two
// never overlap (which would fail with "cannot start a transaction within a transaction"
// or produce duplicate ticket numbers). Single-process server; each transaction is sub-ms.
// Shared by the web queue (routes/senhas.js) and the legacy /e-painel print path (index.js).
let _chain = Promise.resolve();
function runExclusive(fn) {
  const result = _chain.then(fn, fn);
  _chain = result.then(() => {}, () => {});
  return result;
}
module.exports = { runExclusive };
