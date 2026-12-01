const express = require('express');
const cors = require('cors');
const { ImapFlow } = require('imapflow');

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

function limpiarRawMail(raw = '') {
  const partes = raw.split(/\r?\n\r?\n/);
  const soloCuerpo = partes.length > 1 ? partes.slice(1).join('\n') : raw;

  return soloCuerpo
    .replace(/=\r?\n/g, '')
    .replace(/=3D/gi, '=')
    .replace(/=20/g, ' ')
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
  // Evita años comunes
  const n = Number(num);
  if (n >= 1990 && n <= 2035) return false;
  return true;
}

function extraerCodigo(asunto = '', cuerpo = '') {
  // 1. Si el asunto tiene un código de 4 o 6 dígitos, prioriza ese
  const asuntoMatches = asunto.match(/\b(?:\d{6}|\d{4})\b/g) || [];
  for (const m of asuntoMatches) {
    if (esNumeroValido(m)) return m;
  }

  // 2. Busca números de 4 o 6 dígitos cerca de palabras de verificación/código/acceso
  const texto = `${asunto} ${cuerpo}`;
  const frases = [
    /(?:c[oó]digo|verificaci[oó]n|verificar|acceso|seguridad|confirmaci[oó]n|temporal|inicio\s+de\s+sesi[oó]n|code|verify|verification|security|login|sign[\s-]?in|otp|pin)[^0-9]{0,40}(\d{6}|\d{4})\b/gi,
    /\b(\d{6}|\d{4})\b[^0-9]{0,25}(?:es\s+tu\s+c[oó]digo|de\s+verificaci[oó]n|de\s+acceso|de\s+seguridad|is\s+your\s+code|verification\s+code|security\s+code)/gi,
  ];

  for (const regex of frases) {
    let match;
    while ((match = regex.exec(texto)) !== null) {
      const candidato = match[1];
      if (esNumeroValido(candidato)) {
        return candidato;
      }
    }
  }

  // 3. Si el mensaje trata de verificación/código, busca el primer número de 6 o 4 dígitos válido
  if (/c[oó]digo|verific|code|verify|otp|pin|acceso|seguridad|sesi[oó]n/i.test(texto)) {
    const cuerpoMatches = cuerpo.match(/\b(?:\d{6}|\d{4})\b/g) || [];
    for (const m of cuerpoMatches) {
      if (esNumeroValido(m)) return m;
    }
  }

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
          const asunto = msg.envelope?.subject || '';
          const raw = msg.source ? msg.source.toString('utf8') : '';
          const texto = limpiarRawMail(raw);
          const codigo = extraerCodigo(asunto, texto);

          if (codigo) {
            const fechaMsg = msg.envelope?.date ? new Date(msg.envelope.date) : new Date(0);
            if (!encontrado || fechaMsg >= new Date(encontrado.fecha)) {
              encontrado = {
                codigo,
                asunto: asunto || 'Mensaje de verificación',
                fecha: fechaMsg.toISOString(),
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
        mensaje: 'No se encontró ningún código reciente de 4 o 6 dígitos. Pedilo de nuevo en la plataforma y volvé a intentar.',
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
