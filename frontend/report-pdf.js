// frontend/report-pdf.js
// Geração do PDF institucional do relatório. Recebe um payload já montado
// (dados + imagens dos gráficos) e desenha o documento. Sem acoplamento ao DOM.
(function () {
  const NAVY = [11, 58, 130];     // #0b3a82
  const GOLD = [255, 210, 74];    // #ffd24a
  const INK = [31, 41, 55];       // #1f2937
  const MUTED = [120, 130, 145];
  const DARK_CARD = [15, 20, 32]; // fundo escuro p/ os gráficos (texto do chart é claro)

  function gerar(payload) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const M = 40;                 // margem
    let y = 0;

    // ---- Cabeçalho institucional ----
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, pageW, 84, 'F');
    doc.setFillColor(...GOLD);
    doc.rect(0, 84, pageW, 4, 'F');
    if (payload.logoDataUrl) {
      try { doc.addImage(payload.logoDataUrl, 'PNG', M, 18, 50, 50); } catch (e) {}
    }
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text('PREFEITURA MUNICIPAL DE MAFRA', M + 62, 36);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text('Sistema Mafra Atende · Gestão de Atendimento', M + 62, 52);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
    doc.text('RELATÓRIO DE ATENDIMENTO', pageW - M, 34, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text(payload.periodo, pageW - M, 50, { align: 'right' });
    doc.text(payload.filtros, pageW - M, 62, { align: 'right' });
    doc.text('Gerado em: ' + payload.geradoEm, pageW - M, 74, { align: 'right' });
    y = 110;

    // ---- KPIs ----
    y = sectionLabel(doc, 'Resumo do período', M, y);
    const kpis = payload.kpis || [];
    const gap = 10;
    const cardW = (pageW - 2 * M - gap * (kpis.length - 1)) / Math.max(kpis.length, 1);
    kpis.forEach((k, i) => {
      const x = M + i * (cardW + gap);
      doc.setFillColor(244, 247, 252); doc.setDrawColor(225, 232, 244);
      doc.roundedRect(x, y, cardW, 48, 4, 4, 'FD');
      doc.setFillColor(...NAVY); doc.rect(x, y, 3, 48, 'F');
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
      doc.text(String(k.valor), x + 12, y + 24);
      doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      doc.text(String(k.label).toUpperCase(), x + 12, y + 38);
    });
    y += 48 + 16;

    // ---- Gráficos (imagens sobre fundo escuro p/ legibilidade do texto claro do Chart.js) ----
    if (payload.graficos && payload.graficos.length) {
      y = sectionLabel(doc, 'Gráficos', M, y);
      const colW = (pageW - 2 * M - gap) / 2;
      const imgH = 120;
      let col = 0;
      payload.graficos.forEach(g => {
        if (y + imgH + 24 > pageH - 50) { doc.addPage(); y = 50; col = 0; }
        const x = M + col * (colW + gap);
        doc.setFillColor(...DARK_CARD); doc.roundedRect(x, y, colW, imgH + 22, 5, 5, 'F');
        doc.setTextColor(230, 237, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
        doc.text(g.titulo, x + 10, y + 15);
        try { doc.addImage(g.dataUrl, 'PNG', x + 8, y + 20, colW - 16, imgH); } catch (e) {}
        col++;
        if (col === 2) { col = 0; y += imgH + 22 + gap; }
      });
      if (col === 1) y += imgH + 22 + gap;
    }

    // ---- Tabela detalhada ----
    if (payload.tabela && payload.tabela.linhas.length) {
      if (y > pageH - 120) { doc.addPage(); y = 50; }
      y = sectionLabel(doc, 'Detalhamento dos chamados', M, y);
      doc.autoTable({
        startY: y,
        head: [payload.tabela.colunas],
        body: payload.tabela.linhas,
        margin: { left: M, right: M },
        styles: { fontSize: 7.5, cellPadding: 4, textColor: INK },
        headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [247, 249, 252] }
      });
      y = doc.lastAutoTable.finalY + 16;
    }

    // ---- Satisfação ----
    if (payload.satisfacao && payload.satisfacao.resumo) {
      if (y > pageH - 120) { doc.addPage(); y = 50; }
      y = sectionLabel(doc, 'Satisfação dos cidadãos', M, y);
      const r = payload.satisfacao.resumo;
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(22);
      doc.text(String(r.media).replace('.', ','), M, y + 18);
      doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      doc.text(`${r.total} respostas · ${r.pct}% satisfeitos`, M, y + 32);
      y += 44;
      const coments = payload.satisfacao.comentarios || [];
      if (coments.length) {
        doc.autoTable({
          startY: y,
          head: [['Nota', 'Comentário', 'Operador', 'Data']],
          body: coments.map(c => [c.nota, c.texto, c.operador, c.data]),
          margin: { left: M, right: M },
          styles: { fontSize: 7.5, cellPadding: 4, textColor: INK },
          headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
          columnStyles: { 1: { cellWidth: 240 } }
        });
        y = doc.lastAutoTable.finalY + 10;
      }
    }

    // ---- Rodapé com numeração em todas as páginas ----
    const total = doc.internal.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      doc.setDrawColor(225, 232, 244); doc.line(M, pageH - 34, pageW - M, pageH - 34);
      doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      doc.text('Mafra Atende · Relatório gerado automaticamente', M, pageH - 22);
      doc.text(`Página ${p} de ${total}`, pageW - M, pageH - 22, { align: 'right' });
    }

    doc.save(payload.fileName || 'relatorio.pdf');
  }

  function sectionLabel(doc, text, x, y) {
    doc.setTextColor(11, 58, 130); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    doc.text(String(text).toUpperCase(), x, y);
    doc.setDrawColor(229, 233, 240); doc.line(x, y + 5, doc.internal.pageSize.getWidth() - x, y + 5);
    return y + 18;
  }

  window.ReportPDF = { gerar };
})();
