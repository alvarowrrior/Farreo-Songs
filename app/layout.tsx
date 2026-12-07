import "./globals.scss";
import AppShell from "@/components/AppShell";
import MusicPlayerProvider from "@/components/MusicPlayerProvider";
import ProfileSetupDialog from "@/components/ProfileSetupDialog";
import { Inter } from "next/font/google";

const inter = Inter({ subsets: ["latin"], display: "swap" });

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es">
      <head>
        <title>Farreo</title>
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#171719" />
        <link rel="icon" type="image/png" href="/brand/farreo-f-favicon.png" />
        <link rel="shortcut icon" href="/brand/farreo-f-favicon.png" />
        <link rel="apple-touch-icon" href="/brand/farreo-app-icon-192.png" />
      </head>
      <body className={`app-body ${inter.className}`}>
        <MusicPlayerProvider>
          <AppShell>{children}</AppShell>
        </MusicPlayerProvider>
        <ProfileSetupDialog />
      </body>
    </html>
  );
}
