"use client";

import PlaylistLibrary from "@/components/PlaylistLibrary";
import Home from "@/components/preview/Home";
import { usePreview } from "@/lib/preview";

export default function HomePage() {
  return usePreview() ? <Home /> : <PlaylistLibrary />;
}
