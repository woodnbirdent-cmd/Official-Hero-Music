"use client";

import { useEffect, useRef } from "react";
import { setApartViewContentParams, trackMetaEvent } from "@/lib/meta-pixel";

export default function SetApartViewContent() {
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    trackMetaEvent("ViewContent", setApartViewContentParams());
  }, []);

  return null;
}
