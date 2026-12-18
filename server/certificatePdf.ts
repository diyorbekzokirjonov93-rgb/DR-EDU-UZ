import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export type CertificatePdfInput = {
  certificateId: string;
  fullName: string;
  topicName: string;
  score: number;
  total: number;
  issuedAt: Date;
  verificationUrl: string;
  language: 'uz' | 'en' | 'ru';
};

const copy = {
  en: { title: 'CERTIFICATE OF EDUCATIONAL ACHIEVEMENT', awarded: 'This certificate is awarded to', completed: 'for successfully completing the assessment in', result: 'Assessment result', issued: 'Issue date', signature: 'DR Education Platform', sign: 'Academic Achievement', verify: 'Scan to verify', disclaimer: 'DR platform achievement certificate. This is not a government-accredited qualification.' },
  uz: { title: 'TA’LIM YUTUQ SERTIFIKATI', awarded: 'Ushbu sertifikat quyidagi tinglovchiga berildi', completed: 'quyidagi yo‘nalish bo‘yicha baholashni muvaffaqiyatli yakunlagani uchun', result: 'Test natijasi', issued: 'Berilgan sana', signature: 'DR Ta’lim platformasi', sign: 'Ta’lim yutug‘i', verify: 'Tekshirish uchun skanerlang', disclaimer: 'DR platformasining ta’lim yutug‘i sertifikati. Davlat tomonidan akkreditatsiyalangan malaka hujjati emas.' },
  ru: { title: 'СЕРТИФИКАТ ОБ ОБРАЗОВАТЕЛЬНОМ ДОСТИЖЕНИИ', awarded: 'Настоящий сертификат выдан', completed: 'за успешное прохождение оценки по направлению', result: 'Результат теста', issued: 'Дата выдачи', signature: 'Образовательная платформа DR', sign: 'Учебное достижение', verify: 'Сканируйте для проверки', disclaimer: 'Сертификат образовательного достижения платформы DR. Не является государственной квалификацией.' }
} as const;

async function firstReadable(paths: string[]) {
  for (const file of paths) {
    try { await access(file, constants.R_OK); return file; } catch { /* try the next installed system font */ }
  }
  return undefined;
}

async function fonts() {
  const regularCandidates = [process.env.DR_CERT_FONT_REGULAR, ...(process.platform === 'win32' ? ['C:\\Windows\\Fonts\\arial.ttf'] : []), '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf'].filter((value): value is string => Boolean(value));
  const boldCandidates = [process.env.DR_CERT_FONT_BOLD, ...(process.platform === 'win32' ? ['C:\\Windows\\Fonts\\arialbd.ttf'] : []), '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf'].filter((value): value is string => Boolean(value));
  const [regular, bold] = await Promise.all([firstReadable(regularCandidates), firstReadable(boldCandidates)]);
  if (!regular || !bold) throw new Error('Unicode fonts are not configured for DR certificates. Set DR_CERT_FONT_REGULAR and DR_CERT_FONT_BOLD.');
  return { regular, bold };
}

export async function buildCertificatePdf(input: CertificatePdfInput): Promise<Buffer> {
  const font = await fonts();
  const t = copy[input.language];
  const qr = await QRCode.toBuffer(input.verificationUrl, { type: 'png', errorCorrectionLevel: 'H', margin: 1, width: 320, color: { dark: '#101827', light: '#FFFFFF' } });
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, compress: true, info: { Title: `DR.EDU.UZ certificate ${input.certificateId}`, Author: 'DR.EDU.UZ' } });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const width = doc.page.width; const height = doc.page.height;
  doc.rect(0, 0, width, height).fill('#080B12');
  doc.roundedRect(21, 21, width - 42, height - 42, 15).lineWidth(1.4).strokeColor('#3B82F6').stroke();
  doc.roundedRect(33, 33, width - 66, height - 66, 11).lineWidth(.5).strokeColor('#263449').stroke();
  doc.roundedRect(58, 53, 48, 48, 13).fill('#2563EB');
  doc.font(font.bold).fontSize(18).fillColor('#FFFFFF').text('DR', 58, 68, { width: 48, align: 'center', characterSpacing: -1 });
  doc.font(font.bold).fontSize(13).fillColor('#F3F6FC').text('DR.EDU.UZ', 118, 62);
  doc.font(font.regular).fontSize(8).fillColor('#94A3B8').text('One platform. Unlimited knowledge.', 118, 82);
  doc.moveTo(58, 119).lineTo(width - 58, 119).lineWidth(1).strokeColor('#263449').stroke();
  doc.font(font.bold).fontSize(input.language === 'ru' ? 16 : 18).fillColor('#60A5FA').text(t.title, 76, 146, { width: width - 152, align: 'center', characterSpacing: .7 });
  doc.font(font.regular).fontSize(11).fillColor('#CBD5E1').text(t.awarded, 110, 197, { width: width - 220, align: 'center' });
  doc.font(font.bold).fontSize(28).fillColor('#FFFFFF').text(input.fullName, 100, 225, { width: width - 200, height: 62, align: 'center', ellipsis: true });
  doc.moveTo(213, 291).lineTo(width - 213, 291).lineWidth(1).strokeColor('#3B82F6').stroke();
  doc.font(font.regular).fontSize(10).fillColor('#CBD5E1').text(t.completed, 105, 309, { width: width - 210, align: 'center' });
  doc.font(font.bold).fontSize(17).fillColor('#FFFFFF').text(input.topicName, 115, 332, { width: width - 230, height: 37, align: 'center', ellipsis: true });
  doc.font(font.regular).fontSize(9).fillColor('#94A3B8').text(`${t.result}: ${input.score}/${input.total}`, 120, 378, { width: width - 240, align: 'center' });
  const date = new Intl.DateTimeFormat(input.language === 'uz' ? 'uz-UZ' : input.language === 'ru' ? 'ru-RU' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(input.issuedAt);
  doc.font(font.regular).fontSize(8).fillColor('#94A3B8').text(`${t.issued}: ${date}`, 59, 423, { width: 330 });
  doc.font(font.bold).fontSize(9).fillColor('#F3F6FC').text(t.signature, 59, 473, { width: 260 });
  doc.moveTo(59, 468).lineTo(252, 468).lineWidth(.8).strokeColor('#60A5FA').stroke();
  doc.font(font.regular).fontSize(7).fillColor('#94A3B8').text(t.sign, 59, 490, { width: 260 });
  doc.roundedRect(width - 183, 397, 105, 105, 7).fill('#FFFFFF');
  doc.image(qr, width - 177, 403, { width: 93, height: 93 });
  doc.font(font.regular).fontSize(7).fillColor('#94A3B8').text(t.verify, width - 240, 508, { width: 220, align: 'center' });
  doc.font(font.regular).fontSize(5.2).fillColor('#64748B').text(input.verificationUrl, width - 240, 520, { width: 220, height: 15, align: 'center', ellipsis: true });
  doc.font(font.regular).fontSize(6.5).fillColor('#94A3B8').text(`Certificate ID: ${input.certificateId}`, 340, 423, { width: 260, align: 'center' });
  doc.font(font.regular).fontSize(6).fillColor('#64748B').text(t.disclaimer, 58, height - 53, { width: width - 116, align: 'center' });
  doc.end();
  return finished;
}
