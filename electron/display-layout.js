// electron/display-layout.js
// Função pura: decide qual monitor recebe o totem e qual recebe a TV.
// Recebe dados no formato do módulo `screen` do Electron, mas não importa 'electron'.

function isValidIndex(i, len) {
  return Number.isInteger(i) && i >= 0 && i < len;
}

function chooseDisplays({ displays, primaryDisplayId, config }) {
  const cfg = config || {};

  // Override só vale se AMBOS os índices forem válidos; se um faltar/for inválido,
  // ignora o override e usa o padrão (totem no primário, tv no não-primário).
  // 1. Overrides explícitos por índice, quando ambos forem válidos.
  if (isValidIndex(cfg.totemDisplay, displays.length) && isValidIndex(cfg.tvDisplay, displays.length)) {
    return { totem: displays[cfg.totemDisplay], tv: displays[cfg.tvDisplay] };
  }

  // 2. Padrão: totem no primário; tv no primeiro não-primário.
  const totem = displays.find((dsp) => dsp.id === primaryDisplayId) || displays[0];
  const tv = displays.find((dsp) => dsp.id !== totem.id) || null;
  return { totem, tv };
}

module.exports = { chooseDisplays };
