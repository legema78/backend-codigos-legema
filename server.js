const express = require('express');
const cors = require('cors');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const CUENTAS = {
  'aliciasepuede@gmail.com': process.env.APP_PASS_ALICIA,
  'elianaxd444@gmail.com': process.env.APP_PASS_ELIANA,
  'celitaojedas@gmail.com': process.env.APP_PASS_CELITA,
  'arbedigitalnet@gmail.com': process.env.APP_PASS_ARBE,
  'legema78@gmail.com': process.env.APP_PASS_LEGEMA,
};

function htmlATextoLimpio(html = '') {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function esNumeroValido(num) {
  if (!/^(?:\d{4}|\d{6})$/.test(num)) return false;
  const n = Number(num);
  if (n >= 1990 && n <= 2035) return false;
  return true;
}

function extraerCodigo(asunto = '', textoPlano = '', textoHtml = '') {
  const cuerpo = (textoPlano && textoPlano.trim().length > 10)
    ? textoPlano.replace(/\s+/g, ' ').trim()
    : htmlATextoLimpio(textoHtml);

  // Limpia horas (ej. 14:30) para no confundirlas con códigos de 4 dígitos
  const sinHoras = `${asunto} ${cuerpo}`.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');

  // 1. PRIORIDAD TOTAL A 6 DÍGITOS EN EL ASUNTO
  const asunto6 = asunto.match(/(?<!\d)(\d{6})(?!\d)/);
  if (asunto6 && esNumeroValido(asunto6[1])) return asunto6[1];

  // 2. PRIORIDAD TOTAL A 6 DÍGITOS CERCA DE PALABRAS DE CÓDIGO/VERIFICACIÓN
  const frases6 = [
    /(?:c[oó]digo|verificaci[oó]n|verificar|acceso|seguridad|confirmaci[oó]n|temporal|un\s+solo\s+uso|ingresa|usa|code|verify|verification|security|login|sign[\s-]?in|otp|pin)[^0-9]{0,60}(\d{6})(?!\d)/gi,
    /(?<!\d)(\d{6})[^0-9]{0,40}(?:es\s+tu\s+c[oó]digo|c[oó]digo|is\s+your\s+code|verification\s+code)/gi,
  ];
  for (const regex of frases6) {
    let match;
    while ((match = regex.exec(sinHoras)) !== null) {
      if (esNumeroValido(match[1])) return match[1];
    }
  }

  // 3. SI EL CORREO HABLA DE VERIFICACIÓN/STREAMING, TOMA CUALQUIER CÓDIGO DE 6 DÍGITOS ANTES DE BUSCAR DE 4
  if (/c[oó]digo|verific|code|verify|otp|pin|acceso|seguridad|sesi[oó]n|max|hbo|netflix|disney|prime|star/i.test(sinHoras)) {
    const todos6 = sinHoras.match(/(?<!\d)(\d{6})(?!\d)/g) || [];
    for (const m of todos6) {
      if (esNumeroValido(m)) return m;
    }
  }

  // 4. RECIÉN SI NO HABÍA NINGÚN CÓDIGO DE 6 DÍGITOS, BUSCA UNO DE 4 DÍGITOS
  const asunto4 = asunto.match(/(?<!\d)(\d{4})(?!\d)/);
  if (asunto4 && esNumeroValido(asunto4[1])) return asunto4[1];

  const frase4 = sinHoras.match(
    /(?:c[oó]digo(?:\s+de\s+(?:verificaci[oó]n|acceso|seguridad|temporal))?|verification\s+code|sign[\s-]?in\s+code|tu\s+c[oó]digo\s+es)[^0-9]{0,40}(\d{4})(?!\d)/i
  );
  if (frase4 && esNumeroValido(frase4[1])) return frase4[1];

  return null;
}

app.post('/api/codigo', async (req, res) => {
  const email = (req.body?.email || '').trim().toLowerCase();

  if (!email || !CUENTAS[email]) {
    return res.status(404).json({
      ok: false,
      mensaje: 'Ese correo no está habilitado en el sistema.',
    });
  }

  const appPassword = CUENTAS[email];
  if (!appPassword) {
    return res.status(500).json({
      ok: false,
      mensaje: 'Falta configurar la contraseña de aplicación en el servidor.',
    });
  }

  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: email, pass: appPassword },
    logger: false,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    let encontrado = null;

    try {
      const total = client.mailbox.exists;
      if (total > 0) {
        const desde = Math.max(1, total - 9);
        for await (const msg of client.fetch(`${desde}:${total}`, {
          envelope: true,
          source: true,
        })) {
          const parsed = await simpleParser(msg.source);
          const asunto = parsed.subject || msg.envelope?.subject || '';
          const codigo = extraerCodigo(asunto, parsed.text || '', parsed.html || '');

          if (codigo) {
            const fechaMsg = parsed.date || msg.envelope?.date || new Date(0);
            if (!encontrado || new Date(fechaMsg) >= new Date(encontrado.fecha)) {
              encontrado = {
                codigo,
                asunto: asunto || 'Mensaje de verificación',
                fecha: new Date(fechaMsg).toISOString(),
              };
            }
          }
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();

    if (!encontrado) {
      return res.json({
        ok: false,
        mensaje: 'No se encontró ningún código reciente de 4 o 6 dígitos. Pedilo de nuevo y volvé a intentar.',
      });
    }

    return res.json({ ok: true, ...encontrado });
  } catch (err) {
    console.error('Error IMAP:', err.message);
    return res.status(500).json({
      ok: false,
      mensaje: 'Error al consultar la bandeja. Revisá la contraseña de aplicación en Render.',
    });
  }
});

app.get('/', (req, res) => {
  res.send('LEGEMA API activa');
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});
