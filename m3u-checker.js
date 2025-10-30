const fs = require("fs");
const axios = require("axios");
const path = require("path");

// --- Configuración ---
const INPUT_FILE = "lista_original.m3u";
const OUTPUT_FILE = "lista_activa.m3u";
const MAX_CONCURRENT_REQUESTS = 10; // Límite de peticiones simultáneas para no sobrecargar
const REQUEST_TIMEOUT = 5000; // Tiempo de espera para la respuesta (en milisegundos)

/**
 * 1. Analiza el contenido de un archivo M3U/M3U8.
 * @param {string} data - El contenido completo del archivo M3U como una cadena de texto.
 * @returns {Array<{info: string, url: string}>} Lista de objetos de canal.
 */
function parseM3U(data) {
  const lines = data.split(/\r?\n/);
  const channels = [];
  let currentChannelInfo = "";
  let isHeader = true;

  for (const line of lines) {
    if (isHeader) {
      // La primera línea debe ser el encabezado, ignoramos las siguientes líneas de encabezado
      // aunque el formato M3U solo requiere #EXTM3U al inicio.
      if (line.startsWith("#EXTM3U")) {
        isHeader = false;
        continue;
      }
      // Puedes añadir aquí lógica para procesar otros encabezados como #EXT-X-TARGETDURATION, etc.,
      // si estás tratando con M3U8 complejos, pero para este caso simple, basta con ignorarlos.
    }

    if (line.startsWith("#EXTINF")) {
      // Guarda la línea de información del canal
      currentChannelInfo = line;
    } else if (line.trim() !== "" && !line.startsWith("#")) {
      // Si la línea no está vacía, no es un comentario (#) y NO empieza con #EXTINF,
      // asumimos que es la URL del canal inmediatamente posterior al #EXTINF
      if (currentChannelInfo) {
        channels.push({
          info: currentChannelInfo,
          url: line.trim(),
        });
        currentChannelInfo = ""; // Reinicia la info para el siguiente canal
      }
    }
  }
  return channels;
}

/**
 * 2. Verifica si la URL de un canal está activa.
 * @param {string} url - La URL de streaming a verificar.
 * @returns {Promise<boolean>} Retorna true si el canal está activo (responde 2xx o 3xx), false en caso contrario.
 */
async function checkChannelActive(url) {
  try {
    // Usamos el método HEAD, que es más rápido ya que solo pide las cabeceras, no el contenido del stream.
    const response = await axios.head(url, {
      timeout: REQUEST_TIMEOUT,
      maxRedirects: 5, // Permitir redirecciones
      validateStatus: (status) => status >= 200 && status < 400, // Considerar activo si es 2xx o 3xx (redirección)
    });

    // Si llegamos aquí y el estado es 2xx o 3xx, el canal está activo.
    // Se puede añadir lógica más estricta si es necesario (ej: verificar Content-Type).
    return true;
  } catch (error) {
    // Un error puede ser por timeout, 404, 403, error de red, etc.
    // En todos estos casos, consideramos que el canal NO está activo.
    return false;
  }
}

/**
 * 3. Ejecuta el análisis y verificación principal.
 */
async function runChecker() {
  console.log(`Iniciando el análisis de: ${INPUT_FILE}`);

  // --- Cargar y Analizar ---
  let m3uContent;
  try {
    m3uContent = fs.readFileSync(path.join(process.cwd(), INPUT_FILE), "utf8");
  } catch (error) {
    console.error(`Error al leer el archivo ${INPUT_FILE}: ${error.message}`);
    console.log(
      "Asegúrate de que el archivo exista en la misma carpeta que este script."
    );
    return;
  }

  const channels = parseM3U(m3uContent);
  console.log(`Total de canales encontrados: ${channels.length}`);

  if (channels.length === 0) {
    console.log("No se encontraron canales válidos para verificar.");
    return;
  }

  // --- Verificación Concurrente ---
  const activeChannels = [];
  let channelsChecked = 0;

  // Función para manejar la lógica de verificación de un lote de canales
  const checkBatch = async (batch) => {
    const checkPromises = batch.map(async (channel) => {
      const isActive = await checkChannelActive(channel.url);
      if (isActive) {
        activeChannels.push(channel);
      }
      channelsChecked++;
      process.stdout.write(
        `\rVerificando... ${channelsChecked}/${channels.length} canales. Activos: ${activeChannels.length}`
      );
    });
    await Promise.all(checkPromises);
  };

  // Procesar la lista en lotes para controlar la concurrencia
  for (let i = 0; i < channels.length; i += MAX_CONCURRENT_REQUESTS) {
    const batch = channels.slice(i, i + MAX_CONCURRENT_REQUESTS);
    await checkBatch(batch);
  }

  console.log(`\nVerificación completada.`);
  console.log(`Canales activos encontrados: ${activeChannels.length}`);

  // --- Generar y Guardar Nuevo M3U ---
  const newM3uLines = ["#EXTM3U"]; // La lista siempre debe comenzar con #EXTM3U

  for (const channel of activeChannels) {
    newM3uLines.push(channel.info);
    newM3uLines.push(channel.url);
  }

  const newM3uContent = newM3uLines.join("\n");

  try {
    fs.writeFileSync(
      path.join(process.cwd(), OUTPUT_FILE),
      newM3uContent,
      "utf8"
    );
    console.log(`Nueva lista M3U generada exitosamente en: ${OUTPUT_FILE}`);
  } catch (error) {
    console.error(
      `Error al guardar el archivo ${OUTPUT_FILE}: ${error.message}`
    );
  }
}

runChecker();
