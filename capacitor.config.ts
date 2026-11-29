import type { CapacitorConfig } from "@capacitor/cli";

const mobileUrl =
  process.env.CAPACITOR_SERVER_URL ||
  process.env.FARREO_ANDROID_URL ||
  "https://farreo.vercel.app/mobile";

const config: CapacitorConfig = {
  appId: "com.farreo.app",
  appName: "Farreo",
  webDir: "public",
  server: {
    url: mobileUrl,
    cleartext: mobileUrl.startsWith("http://"),
    // Sin red y sin service worker: pagina de musica descargada incluida en la APK.
    errorPath: "offline-app.html",
    // El respaldo local se sirve en este mismo dominio (no en https://localhost)
    // para compartir IndexedDB/localStorage con la web y ver las descargas.
    hostname: new URL(mobileUrl).hostname,
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
