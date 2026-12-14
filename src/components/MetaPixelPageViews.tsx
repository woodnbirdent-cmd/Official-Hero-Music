"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { isAdminPath, trackMetaEvent } from "@/lib/meta-pixel";

/**
 * The base snippet sends PageView on a full load.
 * Client navigations (Next.js App Router) do not run that snippet again.
 */
export default function MetaPixelPageViews() {
  const pathname = usePathname();
  const tracked = useRef<string | null>(null);

  useEffect(() => {
    if (isAdminPath(pathname)) return;
    const pixelReady = typeof window.fbq === "function";
    if (tracked.current === pathname) return;
    const first = tracked.current === null;
    tracked.current = pathname;
    if (first && pixelReady) return;
    trackMetaEvent("PageView");
  }, [pathname]);

  return null;
}
