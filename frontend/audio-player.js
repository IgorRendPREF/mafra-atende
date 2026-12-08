// frontend/audio-player.js — toca uma sequência de .wav de forma FLUIDA (sem gaps),
// usando a Web Audio API: baixa+decodifica cada clipe uma vez (cache) e agenda os
// buffers de forma concatenada com timing preciso. Uma nova chamada cancela a anterior.
// UMD → window.AudioPlayer.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AudioPlayer = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const AudioContextClass = (typeof window !== 'undefined') &&
    (window.AudioContext || window.webkitAudioContext);

  let ctx = null;
  let playToken = 0;                  // incrementa a cada nova fila → invalida a anterior
  let activeSources = [];             // BufferSourceNodes agendados na fila atual
  const bufferCache = new Map();      // nome → AudioBuffer (decodificado uma vez)
  const inFlight = new Map();         // nome → Promise<AudioBuffer|null> (dedupe de carga)

  function ensureCtx() {
    if (!ctx && AudioContextClass) ctx = new AudioContextClass();
    // Política de autoplay: o contexto nasce "suspended" até um gesto do usuário.
    if (ctx && ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return ctx;
  }

  // Desbloqueio do áudio no primeiro gesto (clique/tecla) — só cria/resume o contexto.
  function prime() {
    ensureCtx();
  }

  // Baixa e decodifica um clipe; resolve null se faltar/der erro (a fila pula ele).
  function loadBuffer(name) {
    if (bufferCache.has(name)) return Promise.resolve(bufferCache.get(name));
    if (inFlight.has(name)) return inFlight.get(name);

    const url = '/wave/' + encodeURIComponent(name) + '.wav';
    const p = fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      })
      .then(function (raw) {
        return new Promise(function (resolve, reject) {
          // Forma com callbacks cobre Safari antigo; o retorno cobre navegadores modernos.
          const ret = ctx.decodeAudioData(raw, resolve, reject);
          if (ret && ret.then) ret.then(resolve, reject);
        });
      })
      .then(function (audioBuf) {
        bufferCache.set(name, audioBuf);
        inFlight.delete(name);
        return audioBuf;
      })
      .catch(function (err) {
        inFlight.delete(name);
        console.warn('[audio] arquivo ausente ou inválido:', name, err && err.message);
        return null;
      });

    inFlight.set(name, p);
    return p;
  }

  function stopActive() {
    activeSources.forEach(function (s) {
      try { s.onended = null; s.stop(); } catch (e) { /* já parado */ }
      try { s.disconnect(); } catch (e) { /* ignore */ }
    });
    activeSources = [];
  }

  // files: array de nomes de arquivo (sem caminho e sem extensão).
  function play(files) {
    const myToken = ++playToken;
    const c = ensureCtx();
    if (!c) return;                       // navegador sem Web Audio API
    const names = (files || []).slice();
    if (names.length === 0) { stopActive(); return; }

    Promise.all(names.map(loadBuffer)).then(function (buffers) {
      if (myToken !== playToken) return;  // substituída por uma chamada mais nova
      stopActive();
      // Agenda tudo de uma vez, concatenado, para reprodução sem gaps.
      let when = c.currentTime + 0.04;    // pequena folga para o 1º clipe
      buffers.forEach(function (buf) {
        if (!buf) return;                 // arquivo ausente → pula
        const src = c.createBufferSource();
        src.buffer = buf;
        src.connect(c.destination);
        src.start(when);
        when += buf.duration;
        activeSources.push(src);
      });
    });
  }

  return { play: play, prime: prime };
});
