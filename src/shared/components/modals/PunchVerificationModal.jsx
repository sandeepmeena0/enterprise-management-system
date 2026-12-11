/**
 * @file PunchVerificationModal.jsx
 * @description Captures mandatory GPS Location and live Selfie before Clock In / Clock Out.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Camera, MapPin, RefreshCw, CheckCircle2, X, AlertTriangle, RotateCcw } from 'lucide-react';

export const PunchVerificationModal = ({ isOpen, mode = 'clock_in', onConfirm, onCancel }) => {
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);

  const [location, setLocation] = useState(null);
  const [locationError, setLocationError] = useState('');
  const [loadingLocation, setLoadingLocation] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError('');
    setCameraReady(false);
    stopCamera();
    if (!navigator?.mediaDevices?.getUserMedia) {
      setCameraError('Camera API is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
    } catch (err) {
      setCameraError(err?.message || 'Camera permission denied. Please allow camera access to continue.');
    }
  }, [stopCamera]);

  const fetchLocation = useCallback(() => {
    setLocationError('');
    setLoadingLocation(true);
    if (!navigator?.geolocation) {
      setLoadingLocation(false);
      setLocationError('Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy || 0);
        let address = `${lat}, ${lng}`;
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 4000);
          const geoRes = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
            { signal: ctrl.signal, headers: { Accept: 'application/json' } }
          );
          clearTimeout(timer);
          if (geoRes.ok) {
            const geoJson = await geoRes.json();
            if (geoJson?.display_name) {
              address = geoJson.display_name;
            }
          }
        } catch (_) {}
        setLocation({
          lat,
          lng,
          accuracy,
          address,
          capturedAt: new Date().toISOString()
        });
        setLoadingLocation(false);
      },
      (err) => {
        setLoadingLocation(false);
        setLocationError(
          err?.code === 1
            ? 'Location permission denied. Please allow location access to continue.'
            : (err?.message || 'Unable to fetch GPS location. Please retry.')
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setSelfieDataUrl('');
      setLocation(null);
      setCameraError('');
      setLocationError('');
      setSubmitting(false);
      return;
    }
    startCamera();
    fetchLocation();
    return () => {
      stopCamera();
    };
  }, [isOpen, startCamera, fetchLocation, stopCamera]);

  const handleCaptureSelfie = () => {
    const video = videoRef.current;
    if (!video || !cameraReady) return;
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    setSelfieDataUrl(dataUrl);
    stopCamera();
  };

  const handleRetake = () => {
    setSelfieDataUrl('');
    startCamera();
  };

  const handleSubmit = async () => {
    if (!selfieDataUrl || !location || submitting) return;
    setSubmitting(true);
    try {
      await onConfirm({ selfie: selfieDataUrl, location });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const isClockOut = mode === 'clock_out';
  const canConfirm = Boolean(selfieDataUrl && location && !submitting);

  return (
    <div className="fixed inset-0 z-[1200] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-[460px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/60">
          <div className="flex items-center gap-2.5">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-white ${isClockOut ? 'bg-rose-600' : 'bg-emerald-600'}`}>
              <Camera size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 m-0">
                {isClockOut ? 'Clock Out Verification' : 'Clock In Verification'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">
                Selfie &amp; live GPS location required
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onCancel();
            }}
            className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 flex flex-col gap-3.5">
          {/* Camera / Selfie Box */}
          <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 aspect-[4/3] flex items-center justify-center">
            {selfieDataUrl ? (
              <img src={selfieDataUrl} alt="Captured selfie" className="w-full h-full object-cover" />
            ) : cameraError ? (
              <div className="p-5 text-center text-slate-300 flex flex-col items-center gap-2">
                <AlertTriangle size={24} className="text-amber-400" />
                <p className="text-xs m-0">{cameraError}</p>
                <button
                  type="button"
                  onClick={startCamera}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold border-0 cursor-pointer inline-flex items-center gap-1"
                >
                  <RefreshCw size={12} /> Retry Camera
                </button>
              </div>
            ) : (
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            )}
          </div>

          {/* Capture / Retake Row */}
          <div className="flex items-center justify-between gap-2">
            {!selfieDataUrl ? (
              <button
                type="button"
                disabled={!cameraReady}
                onClick={handleCaptureSelfie}
                className="w-full py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold border-0 cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <Camera size={14} />
                <span>{cameraReady ? 'Capture Selfie' : 'Starting Camera...'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRetake}
                className="w-full py-2 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-200 dark:border-slate-700 cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <RotateCcw size={13} />
                <span>Retake Selfie</span>
              </button>
            )}
          </div>

          {/* GPS Location Status */}
          <div className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            location
              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : locationError
                ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
          }`}>
            <div className="flex items-center gap-2 min-w-0">
              <MapPin size={15} className="shrink-0" />
              <div className="min-w-0">
                {location ? (
                  <div className="font-semibold truncate" title={location.address || `${location.lat}, ${location.lng}`}>
                    {location.address || `${location.lat}, ${location.lng}`} (&#177;{location.accuracy}m)
                  </div>
                ) : locationError ? (
                  <div className="font-medium">{locationError}</div>
                ) : (
                  <div>{loadingLocation ? 'Fetching GPS location...' : 'Waiting for location...'}</div>
                )}
              </div>
            </div>
            {!location && (
              <button
                type="button"
                onClick={fetchLocation}
                disabled={loadingLocation}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-[11px] font-semibold cursor-pointer shrink-0"
              >
                {loadingLocation ? '...' : 'Retry'}
              </button>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/60 dark:bg-slate-800/40">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onCancel();
            }}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={handleSubmit}
            className={`px-4 py-2 rounded-lg border-0 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed ${
              isClockOut ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            <CheckCircle2 size={14} />
            <span>{submitting ? 'Saving...' : (isClockOut ? 'Confirm & Clock Out' : 'Confirm & Clock In')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default PunchVerificationModal;
