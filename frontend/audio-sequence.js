// frontend/audio-sequence.js
// Lógica pura: transforma tokens + dados do ticket numa lista de nomes de
// arquivo .wav (sem caminho e sem extensão). Sem DOM — testável em node:test
// e usável no browser via <script> (expõe window.AudioSequence).

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AudioSequence = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {

  // Decompõe um inteiro 0–999 em nomes de arquivo pt-BR. >= 1000 → dígito-a-dígito.
  function spellNumber(n) {
    n = Math.floor(Number(n));
    if (!isFinite(n) || n < 0) n = 0;
    if (n >= 1000) return String(n).split('');
    if (n === 100) return ['cem'];
    if (n <= 20) return [String(n)];

    const out = [];
    const hundreds = Math.floor(n / 100) * 100;
    const rest = n % 100;
    if (hundreds > 0) out.push(String(hundreds));
    if (rest > 0) {
      if (hundreds > 0) out.push('e');
      if (rest <= 20) {
        out.push(String(rest));
      } else {
        const tens = Math.floor(rest / 10) * 10;
        const units = rest % 10;
        out.push(String(tens));
        if (units > 0) { out.push('e'); out.push(String(units)); }
      }
    }
    return out;
  }

  // Soletra a sigla letra a letra (só A–Z), em minúsculas.
  function spellSigla(sigla) {
    return String(sigla || '')
      .toUpperCase()
      .split('')
      .filter(function (ch) { return ch >= 'A' && ch <= 'Z'; })
      .map(function (ch) { return ch.toLowerCase(); });
  }

  // guiche não-numérico (e não-vazio) ⇒ é uma sala.
  function isSalaGuiche(g) {
    return g !== undefined && g !== null && String(g).trim() !== '' && isNaN(Number(g));
  }

  // tokens: array de strings. ticket: { sigla, numero, guiche }.
  function buildSequence(tokens, ticket) {
    const t = ticket || {};
    const out = [];
    (tokens || []).forEach(function (tok) {
      if (tok === '{sigla}') {
        out.push.apply(out, spellSigla(t.sigla));
      } else if (tok === '{numero}') {
        out.push.apply(out, spellNumber(t.numero));
      } else if (tok === '{guiche}') {
        const g = t.guiche;
        if (g === undefined || g === null || String(g).trim() === '') return;
        if (isSalaGuiche(g)) {
          const m = String(g).match(/[Ss]ala\s+(\d{1,2})/);  // ex.: "Sala 3" → 3
          const n = m ? parseInt(m[1], 10) : 0;
          if (n >= 1 && n <= 3) out.push('sala0' + n);      // sala01/02/03
          else out.push('sala');                            // fallback genérico
        } else {
          out.push.apply(out, spellNumber(Number(g)));      // guichê → soletra o número
        }
      } else if (tok === 'guiche' && isSalaGuiche(t.guiche)) {
        return;                                            // não anuncia "guichê" em sala
      } else {
        out.push(tok); // nome literal de arquivo
      }
    });
    return out;
  }

  return { spellNumber: spellNumber, spellSigla: spellSigla, buildSequence: buildSequence, isSalaGuiche: isSalaGuiche };
});
