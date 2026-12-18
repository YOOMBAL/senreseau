import React, { useEffect, useRef, useState } from 'react';
import { Camera, ScanBarcode, Sparkles, X } from 'lucide-react';
import { generateWoyofalSerial } from '../domain/engineering';

interface BarcodeScannerModalProps {
  open: boolean;
  existingSerials: Set<string>;
  onDetected: (code: string) => void;
  onClose: () => void;
}

export function BarcodeScannerModal({ open, existingSerials, onDetected, onClose }: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState('Initialisation de la caméra…');
  const [manual, setManual] = useState('');
  const [engine, setEngine] = useState<'native' | 'zxing' | 'fallback'>('fallback');

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    let stream: MediaStream | null = null;
    let zxingControls: { stop: () => void } | null = null;

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('Caméra indisponible dans ce navigateur — utilisez la saisie manuelle ou la génération test.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        // 1) API native BarcodeDetector (Chrome Android 13+)
        const BD = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (el: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        if (BD && videoRef.current) {
          setEngine('native');
          setStatus('Scanner matériel actif (BarcodeDetector) — visez le code-barres du compteur.');
          const detector = new BD({ formats: ['code_128', 'ean_13', 'code_39', 'qr_code', 'itf'] });
          const loop = async () => {
            if (!active || !videoRef.current) return;
            try {
              const codes = await detector.detect(videoRef.current);
              if (codes.length > 0 && codes[0].rawValue) {
                onDetected(codes[0].rawValue.trim());
                return;
              }
            } catch {
              // ignore frame
            }
            if (active) requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
          return;
        }

        // 2) Fallback @zxing/browser
        setEngine('zxing');
        setStatus('Scanner optique ZXing actif — visez le code-barres ou QR du compteur.');
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (!active || !videoRef.current) return;
        const reader = new BrowserMultiFormatReader();
        zxingControls = await reader.decodeFromVideoElement(videoRef.current, (result) => {
          if (result && active) {
            onDetected(result.getText().trim());
          }
        });
      } catch (err) {
        if (active) {
          setStatus(`Accès caméra refusé ou indisponible (${(err as Error).message}). Saisie manuelle disponible.`);
        }
      }
    };

    start();
    return () => {
      active = false;
      try { zxingControls?.stop(); } catch { /* ignore */ }
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [open, onDetected]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden sl-card">
        <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between sl-header">
          <span className="font-extrabold text-sm flex items-center gap-2">
            <ScanBarcode className="w-4 h-4 text-emerald-400" />
            Scanner compteur (code-barres / QR)
          </span>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="relative rounded-xl overflow-hidden bg-slate-900 aspect-video flex items-center justify-center">
            <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            <div className="absolute inset-6 border-2 border-emerald-400/80 rounded-lg pointer-events-none" />
            {engine === 'fallback' && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-900/60 text-slate-200">
                <Camera className="w-10 h-10 opacity-50" />
              </div>
            )}
          </div>
          <p className="text-xs text-slate-600">{status}</p>

          <div className="flex gap-2">
            <input
              type="text"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="Saisir le n° manuellement (ex: 04128951234)"
              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
            />
            <button
              type="button"
              onClick={() => manual.trim() && onDetected(manual.trim())}
              className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
            >
              Valider
            </button>
          </div>

          <button
            type="button"
            onClick={() => onDetected(generateWoyofalSerial(existingSerials))}
            className="w-full py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            Simuler un scan Woyofal (11 chiffres — mode test)
          </button>
        </div>
      </div>
    </div>
  );
}
