// ============================================================
// ARCHIVO GAS: Config.gs  (tipo: Script de Apps Script)
// INSTRUCCIÓN: En el editor de GAS, crear un nuevo archivo de script
//              con el nombre "Config" y pegar este contenido
// ============================================================

const CONFIG = {
  DRIVIN: {
    // La API_KEY NO va acá (quedaría en git). Se lee en tiempo de ejecución
    // desde Propiedades del script (ver drivinGet_/drivinPost_ en Drivin.gs),
    // igual que AKER_DOMINIO/AKER_TOKEN.
    BASE_URL: 'https://external.driv.in/api/external/v2'
  },
  SHEETS: {
    USUARIOS:    { id: '1zFI1Ozpm7W5OiH2T5N2Ymt-W364ska4zuOR8h2UJ2OA', tab: 'UsuariosTroncales' },
    DIRECCIONES: { id: '1Q-ji7YQQObdQYcK9rmubKVQjNwWO5in_ugRqRYEsjkg', tab: 'DireccionesTroncales' },
    TRIPULANTES: { id: '1DnRjvrnA7UiwM2ka9Zv8YZMMuCG9LMFo3MOmbxNT8yI', tab: 'TripulantesTroncales' },
    FLOTA:       { id: '1Q1xtZTADwzsY4femRfkc7xnqMXGTI4E98NbPQGOT4x0', tab: 'FlotaTroncales' },
    OTROS_DATOS: {
      id: '18EIK9gLn3lsDGX6GOgquBR8uJbxS_gwAs_D1YzAVT68',
      tabs: {
        RUTAS:             'RutasMaestras',
        ARRASTRES:         'Arrastres',
        ESQUEMAS_COSTOS:   'Esquemas-Costos',
        ESQUEMAS_INGRESOS: 'Esquemas-Ingresos'
      }
    },
    VIAJES:  { id: '1OcT1tcFT-TKbiXKrenhOBSgMBVp9WxKICwg5zmf2CkU', tab: 'ViajesTotalesTroncales' },
    SOCIOS:  { id: '16BUV942_8DIrW741NvxrCSYc7xUKAm0Wi-_3Rb-u3LQ',  tab: 'SociosDeNegocioTroncales' },
    // Detalle de paradas de cada ruta maestra (para armar el itinerario completo
    // en Aker cuando el viaje tiene una Ruta Maestra asignada). Sin "tab" fijo:
    // se resuelve el nombre de la primera pestaña en tiempo de ejecución
    // (ver sheetsPrimeraHoja_ en ServiceAccount.gs) para no depender de que
    // nadie la renombre.
    RUTAS_DETALLE: { id: '1zfiVIeQ3o3b6VbzvL5RMXtU9K_iww9B8X__myVLmjmc' }
  },
  DRIVE: {
    FOLDER_ID: '1pSa_oU7jgxGGWTF85914y8RIxnRQGlKo'
  },
  SESSION_DURATION_HOURS: 8
};

// Nombres de las Mesas Aker que se pueden elegir al crear un plan (ver
// selector "Mesa Aker" en viajes*.html). Sus tokens de 15 caracteres NO van
// acá (son credenciales de Aker) — se leen en tiempo de ejecución desde
// Propiedades del script (ver resolverTokenMesaAker_ en Aker.gs), igual que
// AKER_DOMINIO/AKER_TOKEN.
var MESAS_AKER_NOMBRES = ['NACIONAL', 'GENERAL', 'MELI', 'EXPRESS', 'CHILE'];
