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

function htmlATexto(str = '') {
  return str
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extraerCodigo(textoLimpio) {
  const fraseMatch = textoLimpio.match(
    /(?:c[oó]digo(?:\s+de\s+(?:verificaci[oó]n|acceso|seguridad|inicio))?|verification\s+code|sign[\s-]?in\s+code|code\s+is)[:\s-]*([A-Z0-9]{4,8})\b/i
  );
  if (fraseMatch) return fraseMatch[1];

  const numMatch = textoLimpio.match(/\b(\d{4,8})\b/);
  return numMatch ? numMatch[1] : null;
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
          const raw = msg.source ? msg.source.toString('utf8') : '';
          const texto = htmlATexto(raw);
          const codigo = extraerCodigo(texto);

          if (codigo) {
            encontrado = {
              codigo,
              asunto: msg.envelope?.subject || 'Mensaje de verificación',
              fecha: msg.envelope?.date || new Date().toISOString(),
            };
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
      mensaje: 'Error al consultar la bandeja. Revisá la contraseña de aplicación en Secrets.',
    });
  }
});

app.get('/', (req, res) => {
  res.send('LEGEMA API activa');
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});
