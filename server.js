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

function esCodigoValido(num) {
  if (!/^(?:\d{6}|\d{4})$/.test(num)) return false;
  // Evita años de 4 dígitos
  if (/^\d{4}$/.test(num)) {
    const n = Number(num);
    if (n >= 1990 && n <= 2035) return false;
  }
  return true;
}

function extraerCodigo(asunto = '', textoPlano = '', textoHtml = '') {
  const htmlLimpio = htmlATextoLimpio(textoHtml);
  const textoBase = (textoPlano && textoPlano.trim().length > 10)
    ? `${textoPlano} ${htmlLimpio}`
    : htmlLimpio;

  const limpio = `${asunto} ${textoBase}`
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. Patrón específico de HBO Max / códigos de un solo uso (6 dígitos)
  const hboMatch = limpio.match(
    /(?:c[oó]digo\s+de\s+un\s+solo\s+uso|tu\s+c[oó]digo\s+de\s+un\s+solo\s+uso|c[oó]digo\s+de\s+verificaci[oó]n|c[oó]digo\s+de\s+acceso)[^0-9]{0,60}(\d{6})(?!\d)/i
  );
  if (hboMatch && esCodigoValido(hboMatch[1])) {
    return hboMatch[1];
  }

  // 2. Cualquier número de 6 dígitos cerca de "caduca", "minutos", "código" o "HBO"
  const cerca6 = limpio.match(
    /(?:c[oó]digo|caduca|minutos|hbo|max|verific|acceso|seguridad)[^0-9]{0,80}(\d{6})(?!\d)/i
  );
  if (cerca6 && esCodigoValido(cerca6[1])) {
    return cerca6[1];
  }

  // 3. Cualquier código de 6 dígitos en un correo de verificación / streaming
  if (/c[oó]digo|verific|caduca|hbo|max|netflix|disney|prime|acceso|seguridad/i.test(limpio)) {
    const matches6 = limpio.match(/(?<!\d)\d{6}(?!\d)/g) || [];
    for (const m of matches6) {
      if (esCodigoValido(m)) return m;
    }
  }

  // 4. Si no hay de 6 dígitos, busca de 4 dígitos válido
  const matches4 = limpio.match(/(?<!\d)\d{4}(?!\d)/g) || [];
  for (const m of matches4) {
    if (esCodigoValido(m)) return m;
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
          const parsed = await simpleParser(msg.source);
          const asunto = parsed.subject || msg.envelope?.subject || '';
          const codigo = extraerCodigo(asunto, parsed.text || '', parsed.html || '');

          if (codigo) {
            const fechaMsg = parsed.date || msg.envelope?.date || new Date(0);
            if (!encontrado || new Date(fechaMsg).getTime() >= new Date(encontrado.fecha).getTime()) {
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
        mensaje: 'No se encontró ningún código reciente. Pedilo de nuevo y volvé a intentar.',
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
