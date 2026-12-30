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

function esAnio(num) {
  const n = Number(num);
  return n >= 1990 && n <= 2035;
}

function esCorreoHbo(remitente = '', asunto = '', texto = '') {
  return /hbo|max|warner|hbomax/i.test(`${remitente} ${asunto} ${texto}`);
}

function extraerCodigo(asunto = '', textoPlano = '', textoHtml = '', remitente = '') {
  const htmlLimpio = htmlATextoLimpio(textoHtml);
  const textoBase = (textoPlano && textoPlano.trim().length > 10)
    ? `${textoPlano} ${htmlLimpio}`
    : htmlLimpio;

  const limpio = `${asunto} ${textoBase}`
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/#[0-9a-fA-F]{3,8}\b/g, ' ') // evita colores HEX
    .replace(/\s+/g, ' ')
    .trim();

  const esHbo = esCorreoHbo(remitente, asunto, limpio);

  // 1. Si es HBO/Max: exigir 6 dígitos primero
  if (esHbo) {
    const hboCerca = limpio.match(
      /(?:c[oó]digo(?:\s+de\s+un\s+solo\s+uso|\s+de\s+verificaci[oó]n|\s+de\s+acceso)?|caduca|minutos|hbo|max)[^0-9]{0,80}(\d{6})(?!\d)/i
    );
    if (hboCerca && !esAnio(hboCerca[1])) return hboCerca[1];

    const matches6Hbo = (limpio.match(/(?<!\d)\d{6}(?!\d)/g) || []).filter(m => !esAnio(m));
    if (matches6Hbo.length > 0) return matches6Hbo[0];

    // Si es HBO y NO hay 6 dígitos, devolvemos null para no mostrar un 4 dígitos equivocado
    return null;
  }

  // 2. Otros servicios: primero 6 dígitos cerca de palabras clave
  const cerca6 = limpio.match(
    /(?:c[oó]digo|caduca|minutos|verific|acceso|seguridad)[^0-9]{0,80}(\d{6})(?!\d)/i
  );
  if (cerca6 && !esAnio(cerca6[1])) return cerca6[1];

  if (/c[oó]digo|verific|caduca|netflix|disney|prime|acceso|seguridad/i.test(limpio)) {
    const matches6 = (limpio.match(/(?<!\d)\d{6}(?!\d)/g) || []).filter(m => !esAnio(m));
    if (matches6.length > 0) return matches6[0];
  }

  // 3. Fallback de 4 dígitos solo para otros servicios
  const matches4 = (limpio.match(/(?<!\d)\d{4}(?!\d)/g) || []).filter(m => !esAnio(m));
  if (matches4.length > 0) return matches4[0];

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
    let mejorHbo = null;
    let mejorGeneral = null;

    try {
      const total = client.mailbox.exists;
      if (total > 0) {
        // Revisamos un poco más atrás por si llegaron promos o alertas encima
        const desde = Math.max(1, total - 19);
        for await (const msg of client.fetch(`${desde}:${total}`, {
          envelope: true,
          source: true,
        })) {
          const parsed = await simpleParser(msg.source);
          const remitente = parsed.from?.text || '';
          const asunto = parsed.subject || msg.envelope?.subject || '';
          const codigo = extraerCodigo(asunto, parsed.text || '', parsed.html || '', remitente);

          if (codigo) {
            const fechaMsg = parsed.date || msg.envelope?.date || new Date(0);
            const item = {
              codigo,
              asunto: asunto || 'Mensaje de verificación',
              fecha: new Date(fechaMsg).toISOString(),
            };

            if (esCorreoHbo(remitente, asunto, parsed.text || '')) {
              if (!mejorHbo || new Date(item.fecha) >= new Date(mejorHbo.fecha)) {
                mejorHbo = item;
              }
            } else if (!mejorGeneral || new Date(item.fecha) >= new Date(mejorGeneral.fecha)) {
              mejorGeneral = item;
            }
          }
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();

    const encontrado = mejorHbo || mejorGeneral;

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
