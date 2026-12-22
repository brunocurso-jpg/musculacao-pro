/* Generates editable Excel (.xlsx) and printable PDF (.pdf) workout sheets
 * directly from a user's openGym routines and anamnesis profile, embedding
 * a QR code + upgrade link to unlock the interactive App Pro experience. */
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { exerciseLabelPt } from '../anamnesis/generator.js';

const GOAL_LABEL = {
  hypertrophy: 'Hipertrofia',
  fatloss: 'Emagrecimento e Definição',
  strength: 'Força Pura',
  conditioning: 'Condicionamento e Saúde'
};

const ENV_LABEL = {
  full_gym: 'Academia Completa',
  condo_studio: 'Academia de Condomínio / Estúdio',
  home_dumbbells: 'Em Casa com Halteres',
  home_bodyweight: 'Em Casa (Peso Corporal)'
};

function sheetTabName(rawName, index, used) {
  const clean = String(rawName || `Treino ${index + 1}`)
    .replace(/[*?:\\/\[\]]/g, '')
    .trim()
    .slice(0, 28) || `Treino ${index + 1}`;
  let candidate = clean;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${clean.slice(0, 24)} (${n++})`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function formatPrescription(ex) {
  if (ex.mode === 'time' || ex.sec) {
    return `${ex.sec || 40}s`;
  }
  return `${ex.reps || 10} reps`;
}

export async function buildWorkoutXlsx({ userName, routines, anamnesis, upgradeUrl }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Musculação Pro';
  wb.created = new Date();

  const qrPng = await QRCode.toBuffer(upgradeUrl, { width: 220, margin: 1 });
  const qrImgId = wb.addImage({ buffer: qrPng, extension: 'png' });

  const overview = wb.addWorksheet('Resumo & Acesso App');
  overview.columns = [
    { width: 28 },
    { width: 42 },
    { width: 24 }
  ];

  overview.getCell('A1').value = 'PLANILHA DE TREINO PERSONALIZADA';
  overview.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FF14532D' } };
  overview.getCell('A2').value = `Aluno(a): ${userName || 'Atleta'}`;
  overview.getCell('A2').font = { bold: true, size: 12 };

  const p = anamnesis?.profile || {};
  const infoRows = [
    ['Objetivo', GOAL_LABEL[p.goal] || 'Hipertrofia'],
    ['Frequência Semanal', `${p.daysPerWeek || routines.length || 3}x por semana`],
    ['Duração por Sessão', `${p.sessionMin || 60} min`],
    ['Ambiente', ENV_LABEL[p.environment] || 'Academia'],
    ['Restrições Informadas', Array.isArray(p.restrictions) && p.restrictions.length ? p.restrictions.join(', ') : 'Nenhuma'],
    ['Acesso ao App Pro', upgradeUrl]
  ];
  infoRows.forEach(([k, v], i) => {
    const row = overview.getRow(4 + i);
    row.getCell(1).value = k;
    row.getCell(1).font = { bold: true };
    row.getCell(2).value = v;
  });

  overview.getCell('A11').value = 'Quer ver os vídeos dos exercícios, cronômetro e progressão automática? Aponte a câmera para o QR Code ou acesse o link acima!';
  overview.getCell('A11').font = { italic: true, color: { argb: 'FF1D4ED8' } };
  overview.addImage(qrImgId, { tl: { col: 2.1, row: 3 }, ext: { width: 140, height: 140 } });

  const usedTabs = new Set(['resumo & acesso app']);
  routines.forEach((r, idx) => {
    const ws = wb.addWorksheet(sheetTabName(r.name, idx, usedTabs));
    ws.columns = [
      { width: 6 },
      { width: 40 },
      { width: 10 },
      { width: 14 },
      { width: 12 },
      { width: 14 },
      { width: 14 },
      { width: 14 },
      { width: 14 }
    ];

    ws.getCell('A1').value = r.name || `Treino ${idx + 1}`;
    ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF14532D' } };
    ws.getCell('A2').value = `Desbloquear vídeos & timer no App: ${upgradeUrl}`;
    ws.getCell('A2').font = { size: 10, color: { argb: 'FF1D4ED8' }, underline: true };

    const header = ws.getRow(4);
    header.values = ['#', 'Exercício', 'Séries', 'Reps / Tempo', 'Descanso', 'Sem 1 (kg)', 'Sem 2 (kg)', 'Sem 3 (kg)', 'Sem 4 (kg)'];
    header.eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF166534' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    (r.ex || []).forEach((ex, i) => {
      const row = ws.getRow(5 + i);
      row.values = [
        i + 1,
        exerciseLabelPt(ex.id),
        ex.sets || 3,
        formatPrescription(ex),
        `${ex.rest || 60}s`,
        '', '', '', ''
      ];
      row.getCell(1).alignment = { horizontal: 'center' };
      row.getCell(3).alignment = { horizontal: 'center' };
      row.getCell(4).alignment = { horizontal: 'center' };
      row.getCell(5).alignment = { horizontal: 'center' };
      row.eachCell(cell => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
          bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
          left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
          right: { style: 'thin', color: { argb: 'FFD1D5DB' } }
        };
      });
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function buildWorkoutPdf({ userName, routines, anamnesis, upgradeUrl }) {
  const qrPng = await QRCode.toBuffer(upgradeUrl, { width: 140, margin: 1 });

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const p = anamnesis?.profile || {};
    doc.fontSize(18).fillColor('#14532d').text('PLANILHA DE TREINO PERSONALIZADA', { continued: false });
    doc.moveDown(0.3);
    doc.fontSize(11).fillColor('#111827')
      .text(`Aluno(a): ${userName || 'Atleta'}   |   Objetivo: ${GOAL_LABEL[p.goal] || 'Hipertrofia'}`)
      .text(`Frequência: ${p.daysPerWeek || routines.length || 3}x/sem   |   Sessão: ${p.sessionMin || 60} min   |   Local: ${ENV_LABEL[p.environment] || 'Academia'}`);

    doc.image(qrPng, 465, 36, { width: 85 });
    doc.fontSize(8).fillColor('#1d4ed8').text('App Pro (QR)', 475, 124, { width: 70, align: 'center' });

    doc.moveDown(1.4);
    doc.fontSize(9).fillColor('#374151').text(`Para ver animações dos exercícios, cronômetro e registrar cargas no celular: ${upgradeUrl}`);
    doc.moveDown(1);

    routines.forEach((r, idx) => {
      if (doc.y > 680) doc.addPage();
      doc.fontSize(13).fillColor('#166534').text(`${idx + 1}. ${r.name || 'Treino'}`);
      doc.moveDown(0.3);

      (r.ex || []).forEach((ex, i) => {
        if (doc.y > 760) doc.addPage();
        const label = exerciseLabelPt(ex.id);
        const rx = `${ex.sets || 3} x ${formatPrescription(ex)}  |  Descanso ${ex.rest || 60}s`;
        doc.fontSize(10).fillColor('#111827').text(`${i + 1}. ${label}`, { continued: true });
        doc.fillColor('#4b5563').text(`   —   ${rx}   [Carga: ____ kg]`);
      });
      doc.moveDown(0.8);
    });

    doc.end();
  });
}
