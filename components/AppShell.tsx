"use client";

import { usePathname } from "next/navigation";
import AppSidebar from "@/components/AppSidebar";
import PlaybackQueueIsland from "@/components/PlaybackQueueIsland";
import BackendAuthBridge from "@/components/BackendAuthBridge";
import DesktopDiscVisualController from "@/components/DesktopDiscVisualController";
import DesktopRadioClientLayer from "@/components/DesktopRadioClientLayer";
import DesktopSongRadioContextEnhancer from "@/components/DesktopSongRadioContextEnhancer";
import DesktopYoutubeVideoBackground from "@/components/DesktopYoutubeVideoBackground";
import DesktopYoutubeVideoToggle from "@/components/DesktopYoutubeVideoToggle";
import MobileCurrentTrackClickFix from "@/components/MobileCurrentTrackClickFix";
import MobileAppUpdateLegacyFeedback from "@/components/MobileAppUpdateLegacyFeedback";
import MobileThemeSearchEnhancer from "@/components/MobileThemeSearchEnhancer";
import MusicWaveHeader from "@/components/MusicWaveHeader";
import DesktopSongInfoSidebar from "@/components/DesktopSongInfoSidebar";
import ThemeDiscoverySidebarEnhancer from "@/components/ThemeDiscoverySidebarEnhancer";
import OfflineServiceWorker from "@/components/OfflineServiceWorker";
import PreviewShell from "@/components/preview/PreviewShell";
import { usePreview } from "@/lib/preview";
import RitmoHost from "@/components/ritmo/RitmoHost";
import { useRitmoPhone } from "@/lib/ritmo/touch";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const preview = usePreview();
  const isMobilePage = pathname.startsWith("/mobile");
  // Ritmo en el movil ocupa toda la pantalla: sin barra lateral ni reproductor de escritorio.
  const isPhone = useRitmoPhone();
  const isRitmoPhone = isPhone && pathname.startsWith("/ritmo");
  const isSimplePage = pathname.startsWith("/login") || isMobilePage || isRitmoPhone;

  // El modo sin conexion es autonomo: nada del shell que dependa de la red.
  if (pathname.startsWith("/offline")) {
    return (
      <>
        {/* Firma las peticiones al servidor de musica con la sesion del usuario. */}
        <BackendAuthBridge />
        <OfflineServiceWorker />
        {children}
      </>
    );
  }

  return (
    <>
      <OfflineServiceWorker />
      <BackendAuthBridge />
      {!isSimplePage && <DesktopYoutubeVideoBackground />}
      {!isSimplePage && <DesktopYoutubeVideoToggle />}
      {!isSimplePage && <AppSidebar />}
      {!isSimplePage && <PlaybackQueueIsland />}
      {/* El rediseño lleva los temas al buscador y Estadísticas a la barra: no hace falta inyectarlos. */}
      {!isSimplePage && !preview && <ThemeDiscoverySidebarEnhancer />}
      {!pathname.startsWith("/login") && <PreviewShell mobile={isMobilePage} bare={isRitmoPhone} />}
      {!isSimplePage && <DesktopSongRadioContextEnhancer />}
      {!isSimplePage && <DesktopRadioClientLayer />}
      {!isSimplePage && <DesktopDiscVisualController />}
      {/* En /mobile, la partida rapida del menu de cancion. */}
      {(!isSimplePage || isRitmoPhone || isMobilePage) && <RitmoHost />}
      {isMobilePage && <MobileCurrentTrackClickFix />}
      {isMobilePage && <MobileAppUpdateLegacyFeedback />}
      {isMobilePage && <MobileThemeSearchEnhancer />}
      <MusicWaveHeader simple={isSimplePage} />
      {!isSimplePage && <DesktopSongInfoSidebar />}
      <main className={`app-main app-main--with-wave ${isSimplePage ? "app-main--simple" : "app-main--with-sidebar"}`}>
        {children}
      </main>
    </>
  );
}
