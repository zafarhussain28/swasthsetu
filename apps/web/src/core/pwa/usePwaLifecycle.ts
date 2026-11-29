import { useCallback, useEffect, useRef, useState } from 'react';

export interface PwaLifecycleState {
  needRefresh: boolean;
  offlineReady: boolean;
  storagePersisted: boolean | null;
  applyUpdate: () => Promise<void>;
  dismissUpdate: () => void;
}

/**
 * Registers the versioned `/sw.js` emitted by VitePWA and requests durable storage.
 * Updates NEVER auto-reload; the caller decides when it is safe (never mid-intake).
 */
export function usePwaLifecycle(intakeInProgress = false): PwaLifecycleState {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (navigator.storage?.persist) {
      void navigator.storage
        .persist()
        .then((ok) => setStoragePersisted(ok))
        .catch(() => setStoragePersisted(false));
    }

    if (!('serviceWorker' in navigator)) return;

    const onControllerChange = () => {
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    void navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        if (reg.waiting) {
          waitingWorkerRef.current = reg.waiting;
          setNeedRefresh(true);
        } else if (reg.active) {
          setOfflineReady(true);
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed') {
              if (navigator.serviceWorker.controller) {
                waitingWorkerRef.current = reg.waiting ?? installing;
                setNeedRefresh(true);
              } else {
                setOfflineReady(true);
              }
            }
          });
        });
      })
      .catch(() => undefined);

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    if (intakeInProgress) return Promise.resolve();
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    return Promise.resolve();
  }, [intakeInProgress]);

  const dismissUpdate = useCallback(() => {
    setNeedRefresh(false);
  }, []);

  return {
    needRefresh: needRefresh && !intakeInProgress,
    offlineReady,
    storagePersisted,
    applyUpdate,
    dismissUpdate,
  };
}
