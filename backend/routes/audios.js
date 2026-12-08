// backend/routes/audios.js — lista os arquivos .wav disponíveis em wave/.
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');

const WAVE_DIR = path.join(__dirname, '../../wave');

router.get('/audios', requireAuth, (req, res) => {
  fs.readdir(WAVE_DIR, (err, files) => {
    if (err) return res.status(500).json({ error: 'Não foi possível ler a pasta de áudios' });
    const audios = files
      .filter(f => f.toLowerCase().endsWith('.wav'))
      .map(f => f.slice(0, -4))
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    res.json({ audios });
  });
});

module.exports = router;
