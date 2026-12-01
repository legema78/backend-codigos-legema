function htmlATexto(str = '') {
  return str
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

  // 1. Busca explícitamente cerca de palabras de código o verificación
  const patrones = [
    /(?:c[oó]digo(?:\s+(?:de\s+)?(?:verificaci[oó]n|acceso|seguridad|confirmaci[oó]n|inicio(?:\s+de\s+sesi[oó]n)?|temporal))?|verification\s+code|security\s+code|sign[\s-]?in\s+code|login\s+code|access\s+code|tu\s+c[oó]digo\s+es|your\s+code\s+is)[^A-Z0-9]{0,25}([A-Z0-9]{4,8})\b/i,
    /\b([A-Z0-9]{4,8})\b[^A-Z0-9]{0,25}(?:es\s+tu\s+c[oó]digo|is\s+your\s+(?:verification|security|login|sign[\s-]?in)?\s*code|c[oó]digo\s+de\s+verificaci[oó]n)/i,
  ];

  for (const regex of patrones) {
    const match = texto.match(regex);
    if (match && match[1]) {
      const candidato = match[1].toUpperCase();
      // Evita tomar palabras comunes en mayúscula como CODE, LOGIN, HTML, etc.
      if (!/^(CODE|LOGIN|HTML|HTTP|GMAIL|EMAIL|TEXT|NULL|TRUE|FALSE)$/.test(candidato)) {
        return candidato;
      }
    }
  }

  // 2. Si el asunto menciona código o verificación, busca un número de 4 a 8 dígitos en el asunto
  if (/c[oó]digo|verific|code|verify|otp|pin|acceso|seguridad/i.test(asunto)) {
    const asuntoNum = asunto.match(/\b(\d{4,8})\b/);
    if (asuntoNum) return asuntoNum[1];
  }

  return null;
}
