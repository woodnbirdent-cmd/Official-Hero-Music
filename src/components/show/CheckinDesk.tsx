"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { lookupCheckin, redeemCheckin } from "@/app/checkin/actions";
import { parseTicketCode } from "@/lib/show-codes";
import type { DoorLookup, RedeemResult } from "@/lib/show-types";

const inflightRedeems = new Map<string, Promise<RedeemResult>>();

function redeemInitial(code: string): Promise<RedeemResult> {
  const existing = inflightRedeems.get(code);
  if (existing) return existing;
  const promise = redeemCheckin(code);
  inflightRedeems.set(code, promise);
  return promise;
}

type Detector = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
};

export default function CheckinDesk({ initialCode }: { initialCode: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [manual, setManual] = useState("");
  const [lookupQuery, setLookupQuery] = useState("");
  const [matches, setMatches] = useState<DoorLookup[]>([]);
  const [result, setResult] = useState<RedeemResult | null>(null);
  const [error, setError] = useState("");
  const [scanning, setScanning] = useState(false);
  const [cameraNote, setCameraNote] = useState("");

  useEffect(() => {
    if (!initialCode) return;
    let cancel = false;
    void redeemInitial(initialCode)
      .then((next) => {
        if (!cancel) setResult(next);
      })
      .catch(() => {
        if (!cancel) setError("Could not check that code.");
      });
    return () => {
      cancel = true;
    };
  }, [initialCode]);

  useEffect(() => {
    if (!scanning) return;
    const video = videoRef.current;
    if (!video) return;
    let stop = false;
    let stream: MediaStream | null = null;
    const DetectorCtor = (
      window as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }
    ).BarcodeDetector;

    async function loop(detector: Detector) {
      if (stop || !video) return;
      try {
        const codes = await detector.detect(video);
        const raw = codes.find((code) => code.rawValue)?.rawValue;
        const parsed = raw ? parseTicketCode(raw) : null;
        if (parsed) {
          stop = true;
          stream?.getTracks().forEach((track) => track.stop());
          setScanning(false);
          const next = await redeemCheckin(parsed);
          setResult(next);
          return;
        }
      } catch {
        // Keep scanning while the camera warms up.
      }
      window.setTimeout(() => void loop(detector), 200);
    }

    async function start() {
      if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
        setCameraNote("This browser cannot scan QR codes. Type the code under the QR image.");
        setScanning(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stop) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const node = videoRef.current;
        if (!node) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        node.srcObject = stream;
        await node.play();
        await loop(new DetectorCtor({ formats: ["qr_code"] }));
      } catch {
        setCameraNote("Camera permission is off. Type the code instead.");
        setScanning(false);
      }
    }

    void start();
    return () => {
      stop = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [scanning]);

  async function submitManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      setResult(await redeemCheckin(manual));
    } catch {
      setError("Could not check that code.");
    }
  }

  async function runLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const found = await lookupCheckin(lookupQuery);
      if (found === "locked") {
        setResult({ status: "locked" });
        return;
      }
      setMatches(found);
      if (found.length === 0) setError("No paid ticket matches that name or email.");
    } catch {
      setError("Could not look that up.");
    }
  }

  async function admit(code: string) {
    setError("");
    try {
      const next = await redeemCheckin(code);
      setResult(next);
      if (next.status === "valid" || next.status === "used" || next.status === "early") {
        setMatches((current) => current.map((item) => (item.code === code ? { ...item, used: next.status === "used" || next.status === "valid" } : item)));
      }
    } catch {
      setError("Could not check that code.");
    }
  }

  const headline =
    result && result.status !== "locked" && result.status !== "not_found"
      ? result.status === "used"
        ? "ALREADY USED"
        : result.status === "early"
          ? result.entryLabel
          : "VALID"
      : result?.status === "not_found"
        ? "NOT FOUND"
        : "";

  return (
    <div className="space-y-6 pb-28">
      {result && result.status !== "locked" && (
        <section
          data-checkin-status={result.status}
          className={`border-4 p-5 ${
            result.status === "valid" ? "border-white" : result.status === "early" ? "border-[#e10600]" : result.status === "used" ? "border-hero-accent" : "border-hero-gray"
          }`}
        >
          <p
            className={`font-display text-5xl leading-none sm:text-6xl ${
              result.status === "used" || result.status === "early" ? "text-hero-accent" : "text-white"
            }`}
          >
            {headline}
          </p>
          {(result.status === "valid" || result.status === "used" || result.status === "early") && (
            <>
              <p className="mt-4 text-2xl font-black">{result.buyerName}</p>
              <p className="mt-2 text-xl font-bold uppercase tracking-wide">{result.tierName}</p>
              {result.status !== "early" && (
                <p className="mt-3 text-2xl font-black uppercase" data-entry={result.entryLabel}>
                  {result.entryLabel}
                </p>
              )}
              {result.status === "early" && (
                <p className="mt-3 text-lg font-bold">Not admitted yet. Hold this ticket until its entry time.</p>
              )}
              {result.shirtSize && <p className="mt-3 text-3xl font-black">Shirt {result.shirtSize}</p>}
              {result.status === "used" && <p className="mt-2 text-xl font-black">{result.redeemedLabel}</p>}
              <div className="mt-5 space-y-3">
                {result.flags.map((flag) => (
                  <div key={flag.id} data-flag={flag.flag} className="border-4 border-white bg-white px-4 py-4 text-black">
                    <p className="font-display text-4xl leading-none sm:text-5xl">{flag.flag}</p>
                    {flag.detail && <p className="mt-2 text-xl font-bold uppercase">{flag.detail}</p>}
                    {flag.size && <p className="mt-2 text-3xl font-black">Size {flag.size}</p>}
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}
      {result?.status === "locked" && (
        <p className="text-sm text-hero-accent" role="alert">
          Enter the door password again.
        </p>
      )}
      {error && (
        <p className="text-sm text-hero-accent" role="alert">
          {error}
        </p>
      )}
      <div className="space-y-3">
        <button type="button" className="btn-primary w-full" onClick={() => setScanning((value) => !value)}>
          {scanning ? "Stop camera" : "Scan QR"}
        </button>
        {cameraNote && <p className="text-sm text-hero-muted">{cameraNote}</p>}
        {scanning && <video ref={videoRef} className="aspect-[3/4] w-full bg-hero-dark object-cover" muted playsInline />}
      </div>
      <form onSubmit={submitManual} className="space-y-3">
        <label className="block text-sm">
          <span className="section-label mb-2 block">Or type the code</span>
          <input
            className="input-field text-lg tracking-wider"
            value={manual}
            onChange={(event) => setManual(event.target.value)}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <button type="submit" className="btn-ghost w-full">
          Check code
        </button>
      </form>
      <form onSubmit={runLookup} className="space-y-3 border-t border-hero-gray pt-6">
        <label className="block text-sm">
          <span className="section-label mb-2 block">No QR? Look up name or email</span>
          <input
            className="input-field"
            value={lookupQuery}
            onChange={(event) => setLookupQuery(event.target.value)}
            autoComplete="off"
          />
        </label>
        <button type="submit" className="btn-ghost w-full">
          Find ticket
        </button>
      </form>
      {matches.length > 0 && (
        <ul className="space-y-3">
          {matches.map((item) => (
            <li key={item.code} className="border border-white p-4">
              <p className="text-xl font-black">{item.buyerName}</p>
              <p className="text-sm text-hero-muted">{item.buyerEmail}</p>
              <p className="mt-2 font-bold uppercase">{item.tierName}</p>
              <p className="mt-1 text-lg font-black uppercase">{item.entryLabel}</p>
              {item.shirtSize && <p className="mt-1 text-lg font-black">Shirt {item.shirtSize}</p>}
              <p className="mt-1 text-sm">{item.used ? "Already used" : "Not used yet"}</p>
              <button type="button" className="btn-primary mt-3 w-full" onClick={() => void admit(item.code)}>
                Check in
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
