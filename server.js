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
  // Separa los encabezados técnicos del cuerpo real del mensaje
  const partes = raw.split(/\r?\n\r?\n/);
  const soloCuerpo = partes.length > 1 ? partes.slice(1).join('\n') : raw;

  return soloCuerpo
    // Decodifica saltos suaves y caracteres básicos de quoted-printable
    .replace(/=\r?\n/g, '')
    .replace(/=3D/gi, '=')
    .replace(/=20/g, ' ')
    // Elimina estilos, scripts y etiquetas HTML
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extraerCodigo(asunto = '', cuerpo = '') {
  const texto = `${asunto} ${cuerpo}`;

  // 1. Busca explícitamente cerca de frases de código / verificación / acceso temporal
  const patrones = [
    /(?:c[oó]digo(?:\s+(?:de\s+)?(?:verificaci[oó]n|acceso|seguridad|confirmaci[oó]n|inicio(?:\s+de\s+sesi[oó]n)?|temporal))?|verification\s+code|security\s+code|sign[\s-]?in\s+code|login\s+code|access\s+code|one[\s-]?time\s+(?:code|passcode|password)|otp|tu\s+c[oó]digo\s+es|your\s+code\s+is)[^A-Z0-9]{0,30}([A-Z0-9]{4,8})\b/i,
    /\b([A-Z0-9]{4,8})\b[^A-Z0-9]{0,30}(?:es\s+tu\s+c[oó]digo|is\s+your\s+(?:verification|security|login|sign[\s-]?in)?\s*code|c[oó]digo\s+de\s+verificaci[oó]n)/i,
  ];

  for (const regex of patrones) {
    const match = texto.match(regex);
    if (match && match[1]) {
      const candidato = match[1].toUpperCase();
      if (!/^(CODE|LOGIN|HTML|HTTP|GMAIL|EMAIL|TEXT|NULL|TRUE|FALSE|PARA|ESTE|ESTA|HOME|USER)$/.test(candidato)) {
        return candidato;
      }
    }
  }

  // 2. Si el asunto indica que es un correo de código/verificación, busca un número de 4 a 8 dígitos en el asunto o cuerpo
  if (/c[oó]digo|verific|code|verify|otp|pin|acceso|seguridad|hogar|temporal/i.test(asunto)) {
    const asuntoNum = asunto.match(/\b(\d{4,8})\b/);
    if (asuntoNum) return asuntoNum[1];

    const cuerpoNum = cuerpo.match(/\b(\d{4,8})\b/);
    if (cuerpoNum) return cuerpoNum[1];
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
        mensaje: 'No se encontró ningún código reciente. Pedilo de nuevo en la plataforma y volvé a intentar.',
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
